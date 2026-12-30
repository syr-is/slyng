//! Account files: made here, signed the way the API does it, and read back.

use crate::{
    bundle::{Bundle, Limits, Manifest, Signature, MANIFEST},
    export::{with_room, Archive, Kind},
    import::{record_of, Links},
    storage::is_inside,
    Refused,
};
use anyhow::Result;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{Read, Seek, Write},
};
use syr_crypto_core::{
    canonicalize, create_rotation_statement, derive_did, encode_multibase, encode_root_multibase,
    generate_root_keypair, sign, RotationStatement,
};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

const LIMITS: Limits = Limits {
    entries: 100,
    unpacked: 10_000_000,
    json: 1_000_000,
};
type Keys = ([u8; 32], [u8; 32]);

struct Person {
    did: String,
    current: Keys,
    rotations: Vec<RotationStatement>,
}

fn person() -> Person {
    let current = generate_root_keypair();
    Person {
        did: derive_did(&current.0),
        current,
        rotations: vec![],
    }
}

fn rotated() -> Person {
    let old = person();
    let new = generate_root_keypair();
    let first = encode_root_multibase(&old.current.0);
    let step = create_rotation_statement(&old.did, 1, &first, &new.0, &old.current.1).unwrap();
    Person {
        did: old.did,
        current: new,
        rotations: vec![step],
    }
}

/// A file with room for a signature, or an unsigned one.
fn export(who: &Person, unsigned: bool) -> (Vec<u8>, Value) {
    export_with(who, unsigned, json!(null))
}

fn export_with(who: &Person, unsigned: bool, aegis: Value) -> (Vec<u8>, Value) {
    let mut file = tempfile::tempfile().unwrap();
    let mut archive = Archive::new(file.try_clone().unwrap());
    let post = json!([{ "local_id": "01A", "record": { "title": "Hi \"you\" \u{1F600}" } }]);
    archive.json("records/posts.json", &post).unwrap();
    let identity = json!({ "did": who.did, "rotation_chain": who.rotations, "aegis": aegis });
    archive.json("identity.json", &identity).unwrap();
    let asset = format!("assets/uploads/{}/posts/\"é", who.did);
    archive.start(&asset, Kind::Asset(5)).unwrap();
    archive.write(b"bytes").unwrap();
    archive.end();
    let manifest = Manifest {
        format_version: 2,
        did: who.did.clone(),
        created_at: "2026-01-01T00:00:00.000Z".into(),
        rotation_seq: who.rotations.len() as u64,
        counts: [("posts".to_owned(), 1.into())].into(),
        files: std::mem::take(&mut archive.files),
        unsigned: unsigned.then_some(true),
        signature: None,
    };
    let text = match unsigned {
        true => serde_json::to_vec(&manifest).unwrap(),
        false => with_room(&manifest).unwrap(),
    };
    let place = archive.finish(&text, !unsigned).unwrap();
    let mut bytes = Vec::new();
    file.rewind().unwrap();
    file.read_to_end(&mut bytes).unwrap();
    (bytes, place)
}

/// Replaces the manifest and both checksums in place, as the download does.
fn signed(who: &Person, change: impl FnOnce(&mut Manifest)) -> Vec<u8> {
    let (mut bytes, place) = export(who, false);
    let at = |name: &str| place[name].as_u64().unwrap() as usize;
    let (start, len) = (at("manifest_data"), at("manifest_len"));
    assert!(at("manifest_start") < start);

    let mut manifest: Manifest = serde_json::from_slice(&bytes[start..start + len]).unwrap();
    let payload = canonicalize(&manifest).unwrap();
    let signature = sign(payload.as_bytes(), &who.current.1).unwrap();
    manifest.signature = Some(Signature {
        signed_payload_json: payload,
        signature: encode_multibase(&signature),
        signing_key: encode_root_multibase(&who.current.0),
    });
    change(&mut manifest);
    let mut text = serde_json::to_vec(&manifest).unwrap();
    assert!(text.len() <= len, "the signed manifest fits");
    text.resize(len, b' ');
    bytes[start..start + len].copy_from_slice(&text);
    let crc = crc32fast::hash(&text).to_le_bytes();
    for offset in place["crc_offsets"].as_array().unwrap() {
        let offset = offset.as_u64().unwrap() as usize;
        bytes[offset..offset + 4].copy_from_slice(&crc);
    }
    bytes
}

fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut zip = ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, bytes) in files {
        zip.start_file(*name, SimpleFileOptions::default()).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn check_with(bytes: &[u8], limits: &Limits) -> Result<Bundle> {
    let mut file: File = tempfile::tempfile()?;
    file.write_all(bytes)?;
    file.rewind()?;
    Bundle::check(file, limits, |_| (), &|_| Ok(()))
}

fn check(bytes: &[u8]) -> Result<Bundle> {
    check_with(bytes, &LIMITS)
}

#[track_caller]
fn refused(result: Result<Bundle>, why: &str) {
    let error = result.err().expect("should be refused");
    assert!(error.is::<Refused>(), "{error:#}");
    assert!(error.to_string().contains(why), "{error}");
}

#[test]
fn signed_file_reads_back() {
    for who in [person(), rotated()] {
        let bytes = signed(&who, |_| ());
        let mut zip = ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        for i in 0..zip.len() {
            // Reading to the end compares the checksum.
            std::io::copy(&mut zip.by_index(i).unwrap(), &mut std::io::sink()).unwrap();
        }
        let mut bundle = check(&bytes).unwrap();
        assert_eq!((&bundle.did, bundle.verification), (&who.did, "signed"));
        assert_eq!(bundle.root_key, who.current.0);
        let mut posts = vec![];
        bundle
            .items("records/posts.json", |post, _| {
                posts.push(post);
                Ok(())
            })
            .unwrap();
        assert_eq!(posts[0]["record"]["title"], "Hi \"you\" \u{1F600}");
    }
}

#[test]
fn unsigned_file_is_marked() {
    let who = person();
    assert_eq!(
        check(&export(&who, true).0).unwrap().verification,
        "unsigned"
    );
    // With the locked key inside, it could have been signed.
    refused(
        check(&export_with(&who, true, json!({ "ct": "x" })).0),
        "no valid signature",
    );
    // One that was never signed, or lost its signature, is not the same.
    refused(check(&export(&who, false).0), "no valid signature");
    refused(
        check(&signed(&who, |m| m.unsigned = Some(true))),
        "no valid signature",
    );
}

#[test]
fn wrong_signatures_are_refused() {
    let who = person();
    refused(check(&signed(&who, |m| m.rotation_seq = 7)), "signature");
    let stranger = generate_root_keypair();
    let forged = signed(&who, |m| {
        let s = m.signature.as_mut().unwrap();
        let bytes = sign(s.signed_payload_json.as_bytes(), &stranger.1).unwrap();
        s.signature = encode_multibase(&bytes);
        s.signing_key = encode_root_multibase(&stranger.0);
    });
    refused(check(&forged), "signature");
    // Signed with the first key, after it was replaced.
    let mut old = rotated();
    old.current = person().current;
    refused(check(&signed(&old, |_| ())), "signature");
}

#[test]
fn changed_files_are_refused() {
    let who = person();
    let bytes = signed(&who, |_| ());
    let asset = bytes.windows(5).position(|w| w == b"bytes").unwrap();
    let mut changed = bytes.clone();
    changed[asset] ^= 1;
    refused(check(&changed), "damaged");
    refused(check(&bytes[..bytes.len() / 2]), "damaged");
    refused(check(&bytes[..bytes.len() - 1]), "damaged");
    refused(check(b"not a zip"), "damaged");
    refused(check(&zip_of(&[("a.txt", b"")])), "manifest is missing");

    // The same files with one more, one less, or another one, in a proper zip.
    let mut zip = ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    let mut files = vec![];
    for i in 0..zip.len() {
        let mut file = zip.by_index(i).unwrap();
        let mut content = vec![];
        file.read_to_end(&mut content).unwrap();
        drop(file);
        files.push((
            zip.name_for_index(i).unwrap().unwrap().into_owned(),
            content,
        ));
    }
    let rezip = |files: &[(String, Vec<u8>)]| {
        zip_of(
            &files
                .iter()
                .map(|(n, c)| (&n[..], &c[..]))
                .collect::<Vec<_>>(),
        )
    };
    assert!(check(&rezip(&files)).is_ok());
    let mut more = files.clone();
    more.push(("extra".into(), vec![]));
    refused(check(&rezip(&more)), "damaged");
    refused(check(&rezip(&files[1..])), "damaged");
    files[0].1 = b"[]".to_vec();
    refused(check(&rezip(&files)), "damaged");
}

pub(super) fn v1(did: &str, files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut sorted = files.to_vec();
    sorted.sort();
    let mut digest = Sha256::new();
    for (name, bytes) in sorted {
        digest.update((name.len() as u32).to_be_bytes());
        digest.update((bytes.len() as u32).to_be_bytes());
        digest.update(name);
        digest.update(bytes);
    }
    let manifest =
        json!({ "version": 1, "did": did, "content_digest": hex::encode(digest.finalize()) });
    let manifest = manifest.to_string();
    let mut all = files.to_vec();
    all.push(("manifest.json", manifest.as_bytes()));
    all.push(("export.sig", b"unused"));
    zip_of(&all)
}

#[test]
fn old_files_are_checked_by_their_digest() {
    let who = person();
    let files: [(&str, &[u8]); 2] = [("records/posts.json", b"[]"), ("identity.json", b"{}")];
    let bundle = check(&v1(&who.did, &files)).unwrap();
    assert_eq!(bundle.verification, "legacy-unverified");
    assert_eq!(bundle.root_key, who.current.0);

    let good = v1(&who.did, &files);
    let mut changed = ZipArchive::new(std::io::Cursor::new(good)).unwrap();
    let mut manifest = String::new();
    changed
        .by_name(MANIFEST)
        .unwrap()
        .read_to_string(&mut manifest)
        .unwrap();
    let forged = zip_of(&[
        ("records/posts.json", b"[1]"),
        ("identity.json", b"{}"),
        (MANIFEST, manifest.as_bytes()),
    ]);
    refused(check(&forged), "damaged");
    refused(check(&v1("did:syr:../../x", &files)), "not valid");
}

#[test]
fn too_much_is_refused() {
    let who = person();
    let zeros = vec![0; 3_000_000];
    let bomb = v1(&who.did, &[("assets/a", &zeros), ("assets/b", &zeros)]);
    assert!(bomb.len() < 100_000);
    let limit = |entries, unpacked, json| Limits {
        entries,
        unpacked,
        json,
    };
    refused(
        check_with(&bomb, &limit(100, 5_000_000, 100)),
        "too big when unpacked",
    );
    refused(check_with(&bomb, &limit(3, 10_000_000, 100)), "too many");
    let json = v1(&who.did, &[("records/posts.json", &zeros)]);
    refused(
        check_with(&json, &limit(100, 10_000_000, 1_000_000)),
        "too big when unpacked",
    );

    // One that says it is small: every size of the big entry is replaced.
    let mut liar = v1(&who.did, &[("assets/a", &zeros)]);
    let real = (zeros.len() as u32).to_le_bytes();
    for i in 0..liar.len() - 4 {
        if liar[i..i + 4] == real {
            liar[i..i + 4].copy_from_slice(&10u32.to_le_bytes());
        }
    }
    assert!(check_with(&liar, &limit(100, 1_000_000, 100)).is_err());

    // A record that would not fit in memory is noticed while it is read.
    let huge = format!("[\"{}\"]", "x".repeat(9 * 1024 * 1024));
    let bytes = v1(&who.did, &[("records/posts.json", huge.as_bytes())]);
    let mut bundle = check_with(&bytes, &limit(100, 20_000_000, 20_000_000)).unwrap();
    let error = bundle
        .items("records/posts.json", |_, _| Ok(()))
        .unwrap_err();
    assert!(error.to_string().contains("too big"), "{error}");
}

#[test]
fn links_point_here() {
    let links = Links {
        base: "https://here/b".into(),
        folder: "uploads/d/".into(),
        keys: ["uploads/d/a", "uploads/d/abc"].map(String::from).into(),
    };
    for (text, expected) in [
        ("https://old/uploads/d/abc", "https://here/b/uploads/d/abc"),
        (
            "https://old/uploads/d/a?x=1&y=2",
            "https://here/b/uploads/d/a",
        ),
        (
            "see ![](http://old/s3/uploads/d/abc), ok",
            "see ![](https://here/b/uploads/d/abc), ok",
        ),
        (
            "https://p/?url=https://old/uploads/d/a",
            "https://here/b/uploads/d/a",
        ),
        (
            "https://old/uploads/d/zzz http://x",
            "https://old/uploads/d/zzz http://x",
        ),
        ("uploads/d/a http é httpx", "uploads/d/a http é httpx"),
    ] {
        assert_eq!(links.rewrite(text), expected);
    }
}

#[test]
fn records_never_say_who_owns_them() {
    let links = Links {
        base: "https://here".into(),
        folder: "uploads/d/".into(),
        keys: Default::default(),
    };
    let record = |key: &str| {
        let item = json!({ "local_id": "1", "record": {
            "id": "x", "created_by": "x", "owner_id": "x", "account_id": "x", "folder_id": "x",
            "key": key, "created_at": "2026-01-01T00:00:00Z", "title": "post:1",
        }});
        let (_, record) = record_of(item, &links).unwrap();
        let mut names: Vec<_> = record.into_map().unwrap();
        names.retain(|(name, _)| name.as_text() != Some("title"));
        names
            .into_iter()
            .map(|(name, value)| (name.into_text().unwrap(), value.is_tag()))
            .collect::<Vec<_>>()
    };
    let date = || ("created_at".to_owned(), true);
    assert_eq!(record("transfers/1.zip"), [date()]);
    assert_eq!(record("uploads/d/1"), [date(), ("key".to_owned(), false)]);
    assert!(record_of(json!({ "local_id": 1, "record": {} }), &links).is_none());
    assert!(record_of(json!("x"), &links).is_none());
}

#[test]
fn keys_stay_in_their_folder() {
    assert!(is_inside(
        "uploads/did:syr:z1/",
        "uploads/did:syr:z1/posts/a b.png"
    ));
    for key in [
        "uploads/did:syr:z1/",
        "uploads/did:syr:z2/a",
        "uploads/did:syr:z1/../z2/a",
        "uploads/did:syr:z1//a",
        "uploads/did:syr:z1/./a",
        "uploads/did:syr:z1/a/",
        "uploads/did:syr:z1/a\\b",
        "uploads/did:syr:z1/a\nb",
    ] {
        assert!(!is_inside("uploads/did:syr:z1/", key), "{key}");
    }
}
