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
    collections::HashSet,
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
        Some(did) if *did != bundle.did => refuse("This file belongs to a different account."),
        Some(did) => {
            let mut stored = HashSet::new();
            store(job, did, &mut bundle, &mut stored).inspect_err(|_| {
                if let Err(e) = forget(job, did, &stored) {
                    warn!("{}: files may be left behind: {e:#}", job.transfer.local_id);
                }
            })
        }
    }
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
            "root_key": bundle.root_multibase(),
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

fn store(job: &Job, did: &str, bundle: &mut Bundle, stored: &mut HashSet<String>) -> Result<Value> {
    if !has_account(job, did)? {
        return refuse("This account no longer exists.");
    }
    if job.transfer.token_hash.is_some() {
        store_rotations(job, did, bundle)?;
    }

    let folder = format!("uploads/{did}/");
    store_assets(job, &folder, bundle, stored)?;
    let links = Links {
        base: job.storage.public_base.clone(),
        keys: stored.clone(),
        folder,
    };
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
                    new_root = $r.newRoot, rotated_at = $r.rotatedAt, signature = $r.signature,
                    created_at = time::now()
            }
         }",
        vec![("did", did.into()), ("rotations", cbor(&bundle.rotations)?)],
    )
}

/// Adds the keys to `stored`, each before it is written.
fn store_assets(
    job: &Job,
    folder: &str,
    bundle: &mut Bundle,
    stored: &mut HashSet<String>,
) -> Result<()> {
    let mut keys = HashSet::new();
    let mut ignored = 0;
    bundle.items("assets.json", |item, _| {
        match item["key"].as_str() {
            Some(key) if is_inside(folder, key) => {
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

    for key in keys {
        let Some(mut file) = bundle.file(&format!("assets/{key}"))? else {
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
    }
    Ok(())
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
    if !matches!(record.get("key"), Some(Value::String(key)) if is_inside(&links.folder, key)) {
        record.remove("key");
    }
    Some((id, with_dates(links.rewrite_all(record))?))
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
        let result = guarded(
            self.job,
            "FOR $row IN $rows {
                UPSERT type::thing($table, { created_by: $did, id: $row.id }) MERGE $row.data RETURN NONE
             }",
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
    pub(crate) folder: String,
    pub(crate) keys: HashSet<String>,
}

impl Links {
    fn rewrite_all(&self, record: Map<String, Value>) -> Map<String, Value> {
        record
            .into_iter()
            .map(|(name, value)| (name, self.rewrite_value(value)))
            .collect()
    }

    fn rewrite_value(&self, value: Value) -> Value {
        match value {
            Value::String(text) if text.contains(&self.folder) => self.rewrite(&text).into(),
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
                    out.push_str(key);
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

    /// The longest known key at the first place in the link that has one, and
    /// where it ends.
    fn find_key<'a>(&self, link: &'a str) -> Option<(&'a str, usize)> {
        // A real link has one. More would only be there to keep us busy.
        link.match_indices(&self.folder)
            .take(4)
            .find_map(|(start, _)| {
                let tail = &link[start..];
                let longest = tail
                    .char_indices()
                    .map(|(i, c)| i + c.len_utf8())
                    .take(1024);
                let end = longest
                    .filter(|&end| end > self.folder.len() && self.keys.contains(&tail[..end]))
                    .last()?;
                Some((&tail[..end], start + end))
            })
    }
}
