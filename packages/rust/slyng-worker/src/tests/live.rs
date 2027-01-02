//! Against a real database and storage, given by the usual variables. They
//! empty the database, so point them at throwaway ones:
//! The database must keep its data on disk (`rocksdb:`) as real ones do. The
//! in-memory one now and then lets two workers claim the same job.
//! `cargo test -p slyng-worker -- --ignored --test-threads 1`

use crate::{
    bundle::{Manifest, Signature},
    Claim, Kind, Worker,
};
use serde_json::{json, Value};
use std::{collections::HashSet, io::Cursor, sync::atomic::Ordering::Relaxed, time::Duration};
use syr_crypto_core::{
    canonicalize, create_rotation_statement, derive_did, encode_multibase, encode_root_multibase,
    generate_root_keypair, sign,
};

async fn worker() -> Worker {
    let worker = Worker::from_env().unwrap();
    let schema = "
        DEFINE NAMESPACE IF NOT EXISTS slyng; DEFINE DATABASE IF NOT EXISTS slyng;
        REMOVE TABLE IF EXISTS transfer; REMOVE TABLE IF EXISTS post; REMOVE TABLE IF EXISTS library_upload;
        REMOVE TABLE IF EXISTS emoji; REMOVE TABLE IF EXISTS identity; REMOVE TABLE IF EXISTS profile;
        REMOVE TABLE IF EXISTS local_account; REMOVE TABLE IF EXISTS identity_rotation;
        REMOVE TABLE IF EXISTS identity_alias;
        DEFINE TABLE transfer SCHEMALESS;
        DEFINE INDEX idx_transfer_active ON TABLE transfer COLUMNS active UNIQUE;
        DEFINE TABLE identity_rotation SCHEMALESS;
        DEFINE INDEX idx_identity_rotation_seq ON TABLE identity_rotation COLUMNS did, seq UNIQUE;";
    worker.db.query(schema, json!({})).await.unwrap();
    worker
}

async fn run_sql(worker: &Worker, sql: &str, vars: Value) -> Value {
    worker.db.query(sql, vars).await.unwrap().pop().unwrap()
}

async fn queue(worker: &Worker, id: &str, fields: Value) {
    let sql = "CREATE type::thing('transfer', $id) CONTENT $fields;
        UPDATE type::thing('transfer', $id) SET status = 'queued', attempts = 0,
            queued_at = time::now(), created_at = time::now()";
    run_sql(worker, sql, json!({ "id": id, "fields": fields })).await;
}

async fn row(worker: &Worker, id: &str) -> Value {
    let sql = "SELECT * FROM type::thing('transfer', $id)";
    run_sql(worker, sql, json!({ "id": id })).await[0].clone()
}

async fn settled(worker: &Worker, id: &str) -> Value {
    loop {
        let row = row(worker, id).await;
        if !["queued", "working"].contains(&row["status"].as_str().unwrap()) {
            return row;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

async fn put(worker: &Worker, key: &str, bytes: &[u8]) {
    let mut from = Cursor::new(bytes);
    let write = worker
        .storage
        .write(key, "application/zip", &mut from, |_| Ok(()));
    write.await.unwrap();
}

async fn get(worker: &Worker, key: &str) -> Option<Vec<u8>> {
    let mut object = worker.storage.open(key).await.unwrap()?;
    let mut bytes = vec![];
    while let Some(chunk) = object.next().await.unwrap() {
        bytes.extend_from_slice(&chunk);
    }
    Some(bytes)
}

/// The file is deleted just after the row says the job is over.
async fn gone(worker: &Worker, key: &str) {
    for _ in 0..50 {
        if get(worker, key).await.is_none() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("{key} is still there");
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn every_job_goes_to_one_worker() {
    let one = worker().await;
    for i in 0..40 {
        let fields =
            json!({ "kind": "export", "key": "transfers/x.zip", "active": format!("did:{i}") });
        queue(&one, &format!("job{i}"), fields).await;
    }
    let two = Worker::from_env().unwrap();
    let claims = (0..8).map(|i| {
        let worker = if i % 2 == 0 { one.clone() } else { two.clone() };
        tokio::spawn(async move {
            let mut got = vec![];
            loop {
                match worker.claim().await {
                    Ok(Claim::Job(_, transfer)) => got.push(transfer.local_id),
                    Ok(Claim::Nothing) => return got,
                    Ok(Claim::Taken) => {}
                    Err(e) => println!("claim: {e:#}"),
                }
            }
        })
    });
    let got: Vec<_> = futures::future::join_all(claims)
        .await
        .into_iter()
        .flat_map(Result::unwrap)
        .collect();
    assert_eq!(got.len(), 40);
    assert_eq!(got.iter().collect::<HashSet<_>>().len(), 40);
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn a_late_worker_changes_nothing() {
    let worker = worker().await;
    let active = "did:syr:zLate";
    let fields =
        json!({ "kind": "export", "did": active, "key": "transfers/a.zip", "active": active });
    queue(&worker, "late", fields).await;
    let Claim::Job(first, _) = worker.claim().await.unwrap() else {
        panic!("no job");
    };
    assert!(matches!(worker.claim().await.unwrap(), Claim::Nothing));
    run_sql(
        &worker,
        "UPDATE transfer SET lease_until = time::now() - 1s",
        json!({}),
    )
    .await;
    let Claim::Job(second, again) = worker.claim().await.unwrap() else {
        panic!("an abandoned job is taken over");
    };
    assert_eq!(again.attempts, 2);

    // The late one's own file is cleared away, the row stays as it was.
    put(&worker, "transfers/late.zip", b"x").await;
    let changes = json!({ "status": "ready", "key": "transfers/late.zip" });
    let finish = worker.finish("late", &first, Kind::Export, changes, 0);
    finish.await.unwrap();
    let now = row(&worker, "late").await;
    assert_eq!(
        (&now["status"], &now["key"]),
        (&json!("working"), &json!("transfers/a.zip"))
    );
    assert!(get(&worker, "transfers/late.zip").await.is_none());

    // Put back with a delay, it is not taken at once. It still blocks a second one.
    let back = worker.finish(
        "late",
        &second,
        Kind::Export,
        json!({ "status": "queued" }),
        60,
    );
    back.await.unwrap();
    assert!(matches!(worker.claim().await.unwrap(), Claim::Nothing));
    assert_eq!(row(&worker, "late").await["active"], active);

    run_sql(
        &worker,
        "UPDATE transfer SET retry_at = NONE, worker = 'w'",
        json!({}),
    )
    .await;
    let failed = json!({ "status": "failed", "error": "No." });
    worker
        .finish("late", "w", Kind::Export, failed, 0)
        .await
        .unwrap();
    let now = row(&worker, "late").await;
    assert_eq!(
        (&now["active"], &now["error"]),
        (&json!("late"), &json!("No."))
    );

    // Once it expires, the row goes with its file.
    put(&worker, "transfers/a.zip", b"x").await;
    crate::sweep(&worker.db, &worker.storage).await.unwrap();
    assert!(row(&worker, "late").await.is_object());
    run_sql(
        &worker,
        "UPDATE transfer SET expires_at = time::now() - 1s",
        json!({}),
    )
    .await;
    crate::sweep(&worker.db, &worker.storage).await.unwrap();
    assert!(row(&worker, "late").await.is_null());
    assert!(get(&worker, "transfers/a.zip").await.is_none());
}

/// Does what the API does on a download.
fn sign_file(bytes: &mut [u8], file: &Value, public: &[u8; 32], seed: &[u8; 32]) {
    let at = |name: &str| file[name].as_u64().unwrap() as usize;
    let range = at("manifest_data")..at("manifest_data") + at("manifest_len");
    let mut manifest: Manifest = serde_json::from_slice(&bytes[range.clone()]).unwrap();
    let payload = canonicalize(&manifest).unwrap();
    manifest.signature = Some(Signature {
        signature: encode_multibase(&sign(payload.as_bytes(), seed).unwrap()),
        pq_signature: None,
        signed_payload_json: payload,
        signing_key: encode_root_multibase(public),
    });
    let mut text = serde_json::to_vec(&manifest).unwrap();
    text.resize(range.len(), b' ');
    let crc = crc32fast::hash(&text).to_le_bytes();
    bytes[range].copy_from_slice(&text);
    for offset in file["crc_offsets"].as_array().unwrap() {
        let offset = offset.as_u64().unwrap() as usize;
        bytes[offset..offset + 4].copy_from_slice(&crc);
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn an_account_leaves_and_comes_back() {
    let worker = worker().await;
    let (first, now) = (generate_root_keypair(), generate_root_keypair());
    let did = derive_did(&first.0);
    let genesis = encode_root_multibase(&first.0);
    let step = create_rotation_statement(&did, 1, &genesis, &now.0, &first.1).unwrap();

    let base = &worker.storage.public_base;
    let big: Vec<u8> = (0..20_000_000u32)
        .map(|n| (n.wrapping_mul(n) >> 7) as u8)
        .collect();
    let image = format!("uploads/{did}/posts/1/public/01IMG");
    let video = format!("uploads/{did}/library/01VID");
    let story = format!("uploads/{did}/stories/1/private/01STO");
    let foreign = "uploads/did:syr:zOther/library/1";
    put(&worker, &image, b"\x89PNG\r\n\x1a\nrest").await;
    put(&worker, &video, &big).await;
    put(&worker, &story, b"for friends").await;
    put(&worker, foreign, b"private").await;

    let seed = "
        CREATE local_account:me SET did = $did, username = 'me';
        CREATE profile SET account_id = local_account:me, display_name = 'Me', avatar_url = $image, bio = NONE;
        CREATE identity SET did = $did, public_key = $genesis, aegis_salt = 's', aegis_nonce = 'n',
            aegis_ct = 'c', aegis_tag = 't', aegis_kdf_mem = 1, aegis_kdf_it = 2, aegis_kdf_par = 3;
        CREATE identity_rotation SET did = $did, seq = 1, prev_root = $step.prevRoot, new_root = $step.newRoot,
            rotated_at = $step.rotatedAt, signature = $step.signature;
        FOR $i IN 1..=450 {
            CREATE type::thing('post', { created_by: $did, id: string::concat('01P', <string> (1000 + $i)) })
                SET title = 'note:this', content = $did, media_urls = [$image, $foreign, 'https://else/x'],
                    created_at = d'2026-01-02T03:04:05.678Z', folder_id = folder:x, gone = NONE, empty = NULL
        };
        CREATE type::thing('post', { created_by: $did + 'x', id: '01X' }) SET title = 'not mine';
        CREATE type::thing('library_upload', { created_by: $did, id: '01VID' })
            SET url = $video, key = $video_key, is_story = false, size = 20000000;
        CREATE type::thing('library_upload', { created_by: $did, id: '01STO' })
            SET is_story = true, is_public = false, audience = 'friends', key = $story_key;";
    let link = |key: &str| format!("{base}/{key}");
    let vars = json!({ "did": did, "genesis": genesis, "step": step, "image": link(&image) + "?v=1",
        "video": link(&video), "video_key": video, "story_key": story, "foreign": link(foreign) });
    run_sql(&worker, seed, vars).await;

    let working = tokio::spawn({
        let worker = worker.clone();
        async move { worker.work(2).await }
    });
    let mine = json!({ "kind": "export", "did": did, "active": did, "key": "transfers/first.zip" });
    queue(&worker, "out", mine).await;
    worker.news.wake.notify_one();
    let out = settled(&worker, "out").await;
    assert_eq!(out["status"], "ready", "{out}");
    let mut file = get(&worker, out["key"].as_str().unwrap()).await.unwrap();
    assert_eq!(out["size"], file.len());
    assert!(out["file"]["signed"].as_bool().unwrap());
    sign_file(&mut file, &out["file"], &now.0, &now.1);

    let zip = zip::ZipArchive::new(Cursor::new(&file)).unwrap();
    assert!(!zip.file_names().any(|n| n.unwrap().contains("zOther")));
    drop(zip);

    // Moving: first only the file, then the account made from it.
    let posts = "SELECT * FROM post ORDER BY id";
    let before = run_sql(&worker, posts, json!({})).await;
    worker.storage.delete(&image).await.unwrap();
    worker.storage.delete(&video).await.unwrap();
    worker.storage.delete(&story).await.unwrap();
    let wipe = "DELETE identity_rotation; DELETE library_upload; DELETE post; DELETE profile;
        CREATE profile SET account_id = local_account:me;
        DEFINE FIELD title ON post ASSERT $value != 'bad' OR $value IS NONE;";
    run_sql(&worker, wipe, json!({})).await;
    put(&worker, "transfers/in.zip", &file).await;
    let moving = json!({ "kind": "import", "active": "move:in", "key": "transfers/in.zip", "token_hash": "h" });
    queue(&worker, "in", moving).await;
    worker.news.wake.notify_one();
    let checked = settled(&worker, "in").await;
    assert_eq!(checked["status"], "checked", "{checked}");
    assert_eq!(checked["bundle"]["did"], did);
    assert_eq!(checked["bundle"]["display_name"], "Me");
    assert_eq!(checked["bundle"]["identity"]["aegis"]["kdf"]["it"], 2);

    let again = "UPDATE transfer:in SET did = $did, active = $did, status = 'queued'";
    run_sql(&worker, again, json!({ "did": did })).await;
    worker.news.wake.notify_one();
    let done = settled(&worker, "in").await;
    assert_eq!(done["status"], "done", "{done}");
    let imported = &done["result"]["imported"];
    assert_eq!(imported["posts"], 450);
    assert_eq!(
        (&imported["stories"], &imported["uploads"]),
        (&json!(1), &json!(1))
    );
    assert_eq!(imported["assets"], 3);
    assert_eq!(done["result"]["verification"], "signed");
    gone(&worker, "transfers/in.zip").await;
    assert_eq!(get(&worker, &video).await.unwrap(), big);
    // A story for friends comes along, and stays one.
    assert_eq!(get(&worker, &story).await.unwrap(), b"for friends");
    let kept =
        "SELECT VALUE [key, is_public, audience, url IS NONE] FROM library_upload WHERE is_story";
    assert_eq!(
        run_sql(&worker, kept, json!({})).await,
        json!([[story, false, "friends", true]])
    );

    let after = run_sql(&worker, posts, json!({})).await;
    let theirs = |rows: &Value| {
        let rows = rows.as_array().unwrap().iter();
        let mut rows: Vec<_> = rows.filter(|r| r["title"] != "not mine").cloned().collect();
        for row in &mut rows {
            let row = row.as_object_mut().unwrap();
            row.remove("folder_id");
            row.remove("media_urls");
        }
        rows
    };
    assert_eq!(theirs(&before), theirs(&after));
    assert_eq!(after[0]["media_urls"][0], link(&image));
    let checks = "RETURN [
        (SELECT VALUE type::is::datetime(created_at) FROM post LIMIT 1)[0],
        (SELECT VALUE type::is::string(title) FROM post LIMIT 1)[0],
        (SELECT VALUE new_root FROM identity_rotation)[0],
        (SELECT VALUE display_name FROM profile)[0]
    ]";
    let expected = json!([true, true, encode_root_multibase(&now.0), "Me"]);
    assert_eq!(run_sql(&worker, checks, json!({})).await, expected);

    // The account has a new ID by now, and the file is still its own.
    let new = "did:syr:zNew";
    let rename = "CREATE identity_alias SET did = $did, to = $new;
        CREATE local_account SET did = $new;
        CREATE identity SET did = $new, public_key = 'z', genesis = { root: 'z' };";
    run_sql(&worker, rename, json!({ "did": did, "new": new })).await;
    put(&worker, "transfers/former.zip", &file).await;
    let former =
        json!({ "kind": "import", "did": new, "active": new, "key": "transfers/former.zip" });
    queue(&worker, "former", former).await;
    worker.news.wake.notify_one();
    let done = settled(&worker, "former").await;
    assert_eq!(done["status"], "done", "{done}");
    let video_now = video.replace(&did, new);
    assert_eq!(get(&worker, &video_now).await.unwrap(), big);
    let theirs = "SELECT VALUE [url, key] FROM library_upload WHERE id.created_by = $new AND url";
    assert_eq!(
        run_sql(&worker, theirs, json!({ "new": new })).await,
        json!([[link(&video_now), video_now]])
    );
    // And what stays in the older folder goes into the next file.
    let mine = json!({ "kind": "export", "did": new, "active": new, "key": "transfers/x.zip" });
    let older =
        "UPDATE library_upload SET url = $video, key = $key WHERE id.created_by = $new AND url";
    let vars = json!({ "video": link(&video), "key": video, "new": new });
    run_sql(&worker, older, vars).await;
    queue(&worker, "out2", mine).await;
    worker.news.wake.notify_one();
    let out = settled(&worker, "out2").await;
    assert_eq!(out["status"], "ready", "{out}");
    let whole = get(&worker, out["key"].as_str().unwrap()).await.unwrap();
    let mut zip = zip::ZipArchive::new(Cursor::new(&whole)).unwrap();
    assert!(zip.by_name(&format!("assets/{video}")).is_ok());
    let about: Value = serde_json::from_reader(zip.by_name("identity.json").unwrap()).unwrap();
    assert_eq!(about["former_did"], did);
    assert_eq!(about["genesis"]["root"], "z");
    drop(zip);

    // Someone else's file, and one that is not a file at all.
    let public = generate_root_keypair().0;
    let stranger = derive_did(&public);
    run_sql(
        &worker,
        "CREATE local_account SET did = $did",
        json!({ "did": stranger }),
    )
    .await;
    put(&worker, "transfers/no.zip", &file).await;
    let theirs =
        json!({ "kind": "import", "did": stranger, "active": stranger, "key": "transfers/no.zip" });
    queue(&worker, "no", theirs).await;
    let junk = json!({ "kind": "import", "active": "move:junk", "key": "transfers/junk.zip" });
    put(&worker, "transfers/junk.zip", b"junk").await;
    queue(&worker, "junk", junk).await;
    worker.news.wake.notify_one();
    let no = settled(&worker, "no").await;
    assert_eq!(no["error"], "This file belongs to a different account.");
    let junk = settled(&worker, "junk").await;
    assert_eq!(
        junk["error"],
        "This is not an account file, or it is damaged."
    );
    gone(&worker, "transfers/junk.zip").await;

    worker.stopping.store(true, Relaxed);
    worker.news.wake.notify_one();
    working.await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn one_bad_record_does_not_stop_the_rest() {
    let worker = worker().await;
    let did = derive_did(&generate_root_keypair().0);
    let posts: Vec<_> = (0..500)
        .map(|n| {
            let title = if n % 200 == 7 { "bad" } else { "good" };
            json!({ "local_id": format!("{n:04}"), "record": {
                "title": title, "hidden": false, "tags": ["fake"], "created_at": "2999-01-01T00:00:00Z",
            } })
        })
        .collect();
    let file = super::files::v1(
        &did,
        &[("records/posts.json", json!(posts).to_string().as_bytes())],
    );
    put(&worker, "transfers/bad.zip", &file).await;
    let account = "CREATE local_account SET did = $did;
        CREATE type::thing('post', { created_by: $did, id: '0000' }) SET hidden = true, tags = ['real'];
        DEFINE FIELD title ON post ASSERT $value != 'bad'";
    run_sql(&worker, account, json!({ "did": did })).await;
    let fields = json!({ "kind": "import", "did": did, "active": did, "key": "transfers/bad.zip" });
    queue(&worker, "bad", fields).await;
    let Claim::Job(name, transfer) = worker.claim().await.unwrap() else {
        panic!("no job");
    };
    worker.run(name, *transfer).await;
    let done = settled(&worker, "bad").await;
    assert_eq!(done["result"]["imported"]["posts"], 497, "{done}");
    let stored = run_sql(&worker, "SELECT count() FROM post GROUP ALL", json!({})).await;
    assert_eq!(stored[0]["count"], 497);
    // What the site decides isn't taken from the file.
    let odd = "SELECT count() FROM post WHERE tags != NONE OR created_at > time::now() GROUP ALL;";
    assert_eq!(run_sql(&worker, odd, json!({})).await, json!([]));
    let hidden = "SELECT VALUE id.id FROM post WHERE hidden = true";
    assert_eq!(run_sql(&worker, hidden, json!({})).await, json!(["0000"]));
}
