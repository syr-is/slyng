//! Brings an account in from a file: checks it, then stores its assets and records.

use crate::{
    bundle::{Bundle, Limits, RECORDS},
    db::{datetime, Rejected},
    export::{mime_of, UNKNOWN},
    refuse,
    storage::is_inside,
    Job,
};
use anyhow::Result;
use ciborium::Value as Cbor;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::{
    collections::{HashMap, HashSet},
    fs::File,
    io::{Cursor, Read, Seek, Write},
};
use tracing::warn;

const BATCH_ROWS: usize = 200;
const BATCH_BYTES: usize = 1024 * 1024;
/// The database takes 4 MB at once.
const ROW_MAX: usize = 3_500_000;

pub fn run(job: &Job) -> Result<Value> {
    let (file, size) = download(job)?;
    let limits = Limits {
        entries: 200_000,
        unpacked: job.max_bytes.saturating_mul(2),
        json: 256 * 1024 * 1024,
    };
    let is_new = job.transfer.did.is_none();
    let mut bundle = Bundle::check(
        file,
        &limits,
        |unpacked| job.expect(size + if is_new { 1 } else { 2 } * unpacked),
        &|n| job.advance(n),
    )?;
    match &job.transfer.did {
        None => describe(&mut bundle),
        Some(did) => {
            let ids = moved_ids(job)?;
            // A file from before the account got its new ID is still its own.
            if ids.get(&bundle.did).unwrap_or(&bundle.did) != did {
                return refuse("This file belongs to a different account.");
            }
            let mut stored = HashSet::new();
            store(job, did, ids, &mut bundle, &mut stored).inspect_err(|_| {
                if let Err(e) = forget(job, did, &stored) {
                    warn!("{}: files may be left behind: {e:#}", job.transfer.local_id);
                }
            })
        }
    }
}

/// The new ID of everyone here who had an older one.
fn moved_ids(job: &Job) -> Result<HashMap<String, String>> {
    let rows = job.wait(job.db.rows("SELECT did, to FROM identity_alias", json!({})))?;
    let id = |row: &Value, name: &str| Some(row[name].as_str()?.to_owned());
    Ok(rows
        .iter()
        .filter_map(|row| Some((id(row, "did")?, id(row, "to")?)))
        .collect())
}

fn download(job: &Job) -> Result<(File, u64)> {
    let mut file = tempfile::tempfile()?;
    let Some(mut object) = job.wait(job.storage.open(&job.transfer.key))? else {
        return refuse("The file was not found. Upload it again.");
    };
    let mut size = 0;
    // The rest is roughly as much work again, until the file can be looked into.
    job.expect(object.size * 3);
    while let Some(chunk) = job.wait(object.next())? {
        size += chunk.len() as u64;
        if size > job.max_bytes {
            return refuse("This file is too big for this server.");
        }
        file.write_all(&chunk)?;
        job.advance(chunk.len())?;
    }
    file.rewind()?;
    Ok((file, size))
}

/// For someone new here: what the API needs to make their account.
fn describe(bundle: &mut Bundle) -> Result<Value> {
    if !bundle.identity["aegis"]["ct"].is_string() {
        return refuse(
            "The key of this account is on the device it was made on, not in this file. \
             Sign in with that device first, then import the file in your settings.",
        );
    }
    let profile = bundle.small_json("profile.json")?;
    Ok(json!({
        "status": "checked",
        // Storing the content is a job of its own.
        "attempts": 0,
        "bundle": {
            "did": bundle.did,
            "verification": bundle.verification,
            "identity": bundle.identity,
            "display_name": profile["display_name"].as_str(),
        },
    }))
}

/// The account may have been deleted in the meantime, and its files with it.
/// Then the ones written since have to go too.
fn forget(job: &Job, did: &str, stored: &HashSet<String>) -> Result<()> {
    if stored.is_empty() || has_account(job, did)? {
        return Ok(());
    }
    for key in stored {
        job.wait(job.storage.delete(key))?;
    }
    Ok(())
}

fn has_account(job: &Job, did: &str) -> Result<bool> {
    let account = job.wait(job.db.rows(
        "SELECT id FROM local_account WHERE did = $did LIMIT 1",
        json!({ "did": did }),
    ))?;
    Ok(!account.is_empty())
}

fn store(
    job: &Job,
    did: &str,
    ids: HashMap<String, String>,
    bundle: &mut Bundle,
    stored: &mut HashSet<String>,
) -> Result<Value> {
    if !has_account(job, did)? {
        return refuse("This account no longer exists.");
    }
    if job.transfer.token_hash.is_some() {
        store_rotations(job, did, bundle)?;
    }

    let former = bundle.identity["former_did"].as_str().map(str::to_owned);
    let mut links = Links {
        base: job.storage.public_base.clone(),
        folder: format!("uploads/{did}/"),
        from: [Some(bundle.did.clone()), former]
            .into_iter()
            .flatten()
            .map(|id| format!("uploads/{id}/"))
            .collect(),
        keys: HashSet::new(),
        ids,
    };
    links.keys = store_assets(job, &links, bundle, stored)?;
    let mut imported = json!({ "registries": 0, "assets": links.keys.len() });
    for (name, table) in RECORDS {
        let mut batch = Batch {
            job,
            did,
            table,
            rows: vec![],
            bytes: 0,
            stored: 0,
        };
        bundle.items(&format!("records/{name}.json"), |item, size| {
            if let Some((id, record)) = record_of(item, &links) {
                batch.add(id, record)?;
            }
            job.advance(size as usize)
        })?;
        batch.flush()?;
        imported[name] = batch.stored.into();
    }
    store_profile(job, did, bundle, &links)?;
    Ok(json!({
        "status": "done",
        "result": { "did": did, "imported": imported, "verification": bundle.verification },
    }))
}

/// A write to the account, unless the job was cancelled or taken over. That
/// also keeps a deleted account from being filled again.
fn guarded(job: &Job, statement: &str, vars: Vec<(&str, Cbor)>) -> Result<()> {
    let sql = format!(
        "BEGIN;
         IF (SELECT VALUE worker FROM ONLY type::thing('transfer', $transfer)) != $worker {{ THROW 'stopped' }};
         {statement};
         COMMIT;"
    );
    let vars = [
        ("transfer", Cbor::from(job.transfer.local_id.as_str())),
        ("worker", job.worker.as_str().into()),
    ]
    .into_iter()
    .chain(vars)
    .map(|(name, value)| (name.into(), value))
    .collect();
    job.wait(job.db.insist(&sql, Cbor::Map(vars)))?;
    Ok(())
}

fn cbor(value: &impl Serialize) -> Result<Cbor> {
    Ok(Cbor::serialized(value)?)
}

/// Replaced keys of an account that just moved here. All of them or none: half
/// a history, or one mixed with newer changes, would lock its owner out.
fn store_rotations(job: &Job, did: &str, bundle: &Bundle) -> Result<()> {
    guarded(
        job,
        "IF array::is_empty((SELECT id FROM identity_rotation WHERE did = $did)) {
            FOR $r IN $rotations {
                CREATE identity_rotation SET did = $did, seq = $r.seq, prev_root = $r.prevRoot,
                    previous = $r.previous, new_root = $r.newRoot ?? $r.root, pq_root = $r.pq_root,
                    rotated_at = $r.rotatedAt ?? $r.rotated_at, signature = $r.signature,
                    pq_signature = $r.pq_signature, created_at = time::now()
            }
         }",
        vec![("did", did.into()), ("rotations", cbor(&bundle.rotations)?)],
    )
}

/// Adds the keys to `stored`, each before it is written. Returns what they are
/// called in the file.
fn store_assets(
    job: &Job,
    links: &Links,
    bundle: &mut Bundle,
    stored: &mut HashSet<String>,
) -> Result<HashSet<String>> {
    let mut keys = HashSet::new();
    let mut ignored = 0;
    bundle.items("assets.json", |item, _| {
        match item["key"].as_str() {
            Some(key) if links.key_here(key).is_some() => {
                keys.insert(key.to_owned());
            }
            _ => ignored += 1,
        }
        Ok(())
    })?;
    if ignored > 0 {
        warn!(
            "{}: ignored {ignored} assets of others",
            job.transfer.local_id
        );
    }

    let mut found = HashSet::new();
    for name in keys {
        let Some(key) = links.key_here(&name) else {
            continue;
        };
        let Some(mut file) = bundle.file(&format!("assets/{name}"))? else {
            continue;
        };
        let mut head = Vec::new();
        file.by_ref().take(12).read_to_end(&mut head)?;
        // Never the type the file claims: a web page in the public storage
        // could act as this site.
        let mime = mime_of(&key).or_else(|| sniff(&head)).unwrap_or(UNKNOWN);
        let mut whole = Cursor::new(head).chain(file);
        stored.insert(key.clone());
        job.wait(
            job.storage
                .write(&key, mime, &mut whole, |n| job.advance(n)),
        )?;
        found.insert(name);
    }
    Ok(found)
}

fn sniff(head: &[u8]) -> Option<&'static str> {
    Some(match head {
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [0xff, 0xd8, 0xff, ..] => "image/jpeg",
        [b'G', b'I', b'F', b'8', ..] => "image/gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        [_, _, _, _, b'f', b't', b'y', b'p', ..] => "video/mp4",
        [0x1a, 0x45, 0xdf, 0xa3, ..] => "video/webm",
        _ => return None,
    })
}

/// An item of a records file, made fit for this server. Who owns it is never
/// taken from the file.
pub(crate) fn record_of(item: Value, links: &Links) -> Option<(String, Cbor)> {
    let Value::Object(mut item) = item else {
        return None;
    };
    let Some(Value::String(id)) = item.remove("local_id").filter(|id| id != "") else {
        return None;
    };
    let Some(Value::Object(mut record)) = item.remove("record") else {
        return None;
    };
    for field in ["id", "created_by", "owner_id", "account_id", "folder_id"] {
        record.remove(field);
    }
    // Files are shared and deleted by this key.
    let key = record.remove("key");
    let mut record = links.rewrite_all(record);
    if let Some(key) = key.and_then(|key| links.key_here(key.as_str()?)) {
        record.insert("key".into(), key.into());
    }
    Some((id, with_dates(record)?))
}

fn with_dates(record: Map<String, Value>) -> Option<Cbor> {
    let fields = record.into_iter().map(|(name, value)| {
        let date = matches!(&name[..], "created_at" | "updated_at" | "published_at")
            .then(|| chrono::DateTime::parse_from_rfc3339(value.as_str()?).ok())
            .flatten();
        let value = match date {
            Some(date) => datetime(date.to_utc()),
            None => cbor(&value).ok()?,
        };
        Some((name.into(), value))
    });
    Some(Cbor::Map(fields.collect::<Option<_>>()?))
}

struct Batch<'a> {
    job: &'a Job,
    did: &'a str,
    table: &'static str,
    rows: Vec<Cbor>,
    bytes: usize,
    stored: u64,
}

impl Batch<'_> {
    fn add(&mut self, id: String, record: Cbor) -> Result<()> {
        let row = Cbor::Map(vec![("id".into(), id.into()), ("data".into(), record)]);
        let mut bytes = Vec::new();
        ciborium::into_writer(&row, &mut bytes)?;
        if bytes.len() > ROW_MAX {
            warn!(
                "{}: skipped a {} that is too big",
                self.job.transfer.local_id, self.table
            );
            return Ok(());
        }
        if self.rows.len() == BATCH_ROWS || self.bytes + bytes.len() > BATCH_BYTES {
            self.flush()?;
        }
        self.bytes += bytes.len();
        self.rows.push(row);
        Ok(())
    }

    fn flush(&mut self) -> Result<()> {
        self.bytes = 0;
        let rows = std::mem::take(&mut self.rows);
        self.store(rows)
    }

    /// Halves a batch that is refused until only the bad rows are left out.
    fn store(&mut self, mut rows: Vec<Cbor>) -> Result<()> {
        if rows.is_empty() {
            return Ok(());
        }
        // What an admin hid stays hidden, whatever the file says. The API looks for the
        // hashtags again, and nothing goes to the top by being from the future.
        let statement = if self.table == "post" {
            "FOR $row IN $rows {
                LET $post = type::thing($table, { created_by: $did, id: $row.id });
                LET $hidden = (SELECT VALUE hidden FROM $post)[0];
                UPSERT $post MERGE $row.data RETURN NONE;
                UPDATE $post SET hidden = $hidden, tags = NONE,
                    created_at = IF created_at > time::now() { time::now() } ELSE { created_at }
                    RETURN NONE
             }"
        } else {
            "FOR $row IN $rows {
                UPSERT type::thing($table, { created_by: $did, id: $row.id }) MERGE $row.data RETURN NONE
             }"
        };
        let result = guarded(
            self.job,
            statement,
            vec![
                ("table", self.table.into()),
                ("did", self.did.into()),
                ("rows", Cbor::Array(rows.clone())),
            ],
        );
        match result {
            Ok(()) => self.stored += rows.len() as u64,
            Err(e) if !e.is::<Rejected>() || e.to_string().contains("stopped") => return Err(e),
            Err(e) if rows.len() == 1 => {
                warn!(
                    "{}: skipped a {}: {e:#}",
                    self.job.transfer.local_id, self.table
                );
            }
            Err(_) => {
                let rest = rows.split_off(rows.len() / 2);
                self.store(rows)?;
                self.store(rest)?;
            }
        }
        self.job.advance(0)
    }
}

fn store_profile(job: &Job, did: &str, bundle: &mut Bundle, links: &Links) -> Result<()> {
    let profile = bundle.small_json("profile.json")?;
    let fields: Map<_, _> = ["display_name", "bio", "avatar_url", "banner_url"]
        .into_iter()
        .filter_map(|name| {
            Some((
                name.to_owned(),
                links.rewrite(profile[name].as_str()?).into(),
            ))
        })
        .collect();
    if fields.is_empty() {
        return Ok(());
    }
    guarded(
        job,
        "LET $account = (SELECT id FROM local_account WHERE did = $did LIMIT 1)[0].id;
         UPDATE profile MERGE $fields WHERE account_id = $account;
         UPDATE profile SET updated_at = time::now() WHERE account_id = $account",
        vec![("did", did.into()), ("fields", cbor(&fields)?)],
    )
}

/// Points links to the files that came along at this server's copies.
pub(crate) struct Links {
    pub(crate) base: String,
    /// Where this account's files are here.
    pub(crate) folder: String,
    /// Where they were. With an older ID, the account had another folder.
    pub(crate) from: Vec<String>,
    /// The files that came along, by the names they had.
    pub(crate) keys: HashSet<String>,
    pub(crate) ids: HashMap<String, String>,
}

impl Links {
    /// What a file of theirs is called here. `None` for anybody else's.
    fn key_here(&self, key: &str) -> Option<String> {
        let from = self.from.iter().find(|from| is_inside(from, key))?;
        Some(format!("{}{}", self.folder, &key[from.len()..]))
    }

    /// An ID, or `<id>:<record>`, of someone who has a new one.
    fn with_new_id(&self, text: &str) -> Option<String> {
        let end = "did:syr:".len()
            + text
                .strip_prefix("did:syr:")?
                .find(':')
                .unwrap_or(text.len());
        let (did, rest) = text.split_at(end.min(text.len()));
        Some(self.ids.get(did)?.to_owned() + rest)
    }

    fn rewrite_all(&self, record: Map<String, Value>) -> Map<String, Value> {
        record
            .into_iter()
            .map(|(name, value)| (name, self.rewrite_value(value)))
            .collect()
    }

    fn rewrite_value(&self, value: Value) -> Value {
        match value {
            Value::String(text) => match self.with_new_id(&text) {
                Some(new) => new.into(),
                None => self.rewrite(&text).into(),
            },
            Value::Array(items) => items.into_iter().map(|v| self.rewrite_value(v)).collect(),
            Value::Object(fields) => self.rewrite_all(fields).into(),
            other => other,
        }
    }

    /// Links can be anywhere in a text, as in Markdown. The host and the query
    /// go, what follows the link stays.
    pub(crate) fn rewrite(&self, text: &str) -> String {
        let ends = |c: char| c.is_whitespace() || "\"'\\)<>".contains(c);
        let mut out = String::with_capacity(text.len());
        let mut rest = text;
        while let Some(start) = rest.find("http") {
            let (before, from) = rest.split_at(start);
            out.push_str(before);
            let link = &from[..from.find(ends).unwrap_or(from.len())];
            let is_link = link.starts_with("http://") || link.starts_with("https://");
            match self.find_key(link).filter(|_| is_link) {
                Some((key, after)) => {
                    out.push_str(&self.base);
                    out.push('/');
                    out.push_str(&key);
                    rest = match link[after..].starts_with('?') {
                        true => &from[link.len()..],
                        false => &from[after..],
                    };
                }
                None => {
                    let skipped = if is_link { link.len() } else { "http".len() };
                    out.push_str(&from[..skipped]);
                    rest = &from[skipped..];
                }
            }
        }
        out + rest
    }

    /// The longest known key at the first place in the link that has one, as it
    /// is called here, and where it ends.
    fn find_key(&self, link: &str) -> Option<(String, usize)> {
        // A real link has one. More would only be there to keep us busy.
        let places = |from| link.match_indices(from).take(4);
        self.from
            .iter()
            .flat_map(|from| places(from.as_str()))
            .find_map(|(start, from)| {
                let tail = &link[start..];
                let longest = tail
                    .char_indices()
                    .map(|(i, c)| i + c.len_utf8())
                    .take(1024);
                let end = longest
                    .filter(|&end| end > from.len() && self.keys.contains(&tail[..end]))
                    .last()?;
                Some((self.key_here(&tail[..end])?, start + end))
            })
    }
}
