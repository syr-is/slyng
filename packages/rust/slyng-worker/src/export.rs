//! Writes an account to a file: its records, its assets, and a manifest.

use crate::{
    bundle::{Manifest, MANIFEST, RECORDS},
    db::iso,
    refuse, Job,
};
use anyhow::{Context, Result};
use serde::Serialize;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::File,
    io::{BufWriter, Seek, Write},
};
use syr_crypto_core::canonicalize;
use tracing::warn;
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

const PAGE: usize = 200;
/// What reading one record counts for, next to the bytes of the assets.
const RECORD_WORK: usize = 8192;
/// The key, the signature and the second one with their names. That one alone
/// takes about 4600 bytes.
const SIGNATURE_ROOM: usize = 5120;

pub fn run(job: &Job) -> Result<Value> {
    let did = job.transfer.did.as_deref().context("an export of nobody")?;
    let key = fresh_key(job)?;

    let mut file = tempfile::tempfile()?;
    let manifest = write(job, did, &mut file)?;
    let size = file.seek(std::io::SeekFrom::End(0))?;
    file.rewind()?;
    job.wait(
        job.storage
            .write(&key, "application/zip", &mut file, |n| job.advance(n)),
    )?;
    Ok(json!({ "status": "ready", "key": key, "size": size, "file": manifest }))
}

/// Every attempt writes to an object of its own: a late worker that lost the job
/// would otherwise replace a file whose offsets are already on the row.
fn fresh_key(job: &Job) -> Result<String> {
    let key = format!("transfers/{}.zip", hex::encode(rand::random::<[u8; 16]>()));
    let ours = job.wait(job.db.rows(
        "UPDATE transfer SET key = $key WHERE id = type::thing('transfer', $id) AND worker = $worker",
        json!({ "key": key, "id": job.transfer.local_id, "worker": job.worker }),
    ))?;
    anyhow::ensure!(!ours.is_empty(), "stopped");
    job.wait(job.storage.delete(&job.transfer.key))?;
    Ok(key)
}

fn write(job: &Job, did: &str, file: &mut File) -> Result<Value> {
    let account = job.wait(job.db.insist(
        "SELECT * FROM identity WHERE did = $did LIMIT 1;
         SELECT * FROM identity_rotation WHERE did = $did ORDER BY seq ASC;
         SELECT * FROM profile WHERE account_id = (SELECT id FROM local_account WHERE did = $did LIMIT 1)[0].id LIMIT 1;
         SELECT VALUE did FROM identity_alias WHERE to = $did LIMIT 1;
         SELECT kind, bot_did, identity, server_id, origin, created_at, expires_at, last_used_at
            FROM connection WHERE did = $did ORDER BY created_at ASC;
         SELECT created_at, statement FROM key_grant WHERE did = $did ORDER BY created_at ASC;
         SELECT created_at, statement FROM key_revocation WHERE did = $did ORDER BY created_at ASC;
         SELECT team_id.name AS team, role, state, created_at
            FROM bot_team_member WHERE user_id = $did ORDER BY created_at ASC;
         SELECT bot_did, state, created_at
            FROM bot_tester WHERE user_id = $did ORDER BY created_at ASC;",
        json!({ "did": did }),
    ))?;
    let [identity, rotations, profile, former, connections, grants, revocations, teams, testing] =
        &account[..]
    else {
        anyhow::bail!("database: missing answers");
    };
    let identity = &identity[0];
    if identity.is_null() {
        return refuse("This account no longer exists.");
    }
    let rotations = rotations
        .as_array()
        .into_iter()
        .flatten()
        .map(rotation)
        .collect::<Vec<_>>();
    let former = former[0].as_str();

    let mut records = 0;
    for table in RECORDS
        .map(|(_, table)| table)
        .into_iter()
        .collect::<BTreeSet<_>>()
    {
        let rows = job.wait(job.db.rows(
            &format!("SELECT count() AS n FROM {} GROUP ALL", owned_by("$did")),
            json!({ "table": table, "did": did }),
        ))?;
        records += rows.first().and_then(|r| r["n"].as_u64()).unwrap_or(0);
    }
    // Files don't move when an account gets a new ID.
    let folders: Vec<_> = [Some(did), former]
        .into_iter()
        .flatten()
        .map(|id| format!("uploads/{id}/"))
        .collect();
    // Assets come down from the storage and go back up inside the file. Which
    // ones are needed shows later, so this starts with all there are.
    let expect = |assets: u64| job.expect(records * RECORD_WORK as u64 + 2 * assets);
    let mut asset_bytes = 0;
    for folder in &folders {
        job.wait(job.storage.list(folder, |_, size| asset_bytes += size))?;
    }
    expect(asset_bytes);

    let mut archive = Archive::new(file.try_clone()?);
    let mut counts = BTreeMap::from([("registries".to_owned(), 0.into())]);
    let mut assets = Assets {
        base: format!("{}/", job.storage.public_base),
        folders,
        keys: BTreeSet::new(),
    };
    for (name, table) in RECORDS {
        archive.start(&format!("records/{name}.json"), Kind::Json)?;
        let n = write_records(job, did, name, table, &mut archive, &mut assets)?;
        archive.end();
        counts.insert(name.to_owned(), n.into());
    }

    if let Some(profile) = profile.get(0) {
        assets.collect(profile);
        let fields = [
            "display_name",
            "bio",
            "avatar_url",
            "banner_url",
            "content_signature",
            "signed_payload_json",
            "signing_device_public_key",
        ];
        archive.json(
            "profile.json",
            &fields
                .map(|f| (f, &profile[f]))
                .into_iter()
                .collect::<BTreeMap<_, _>>(),
        )?;
    }
    let locked_key = locked_key(identity);
    let mut about = json!({
        "did": did,
        "public_key": identity["public_key"],
        "rotation_chain": rotations,
    });
    if let Some(locked) = &locked_key {
        about["aegis"] = locked.clone();
    }
    if !identity["genesis"].is_null() {
        about["genesis"] = identity["genesis"].clone();
    }
    if let Some(former) = former {
        about["former_did"] = former.into();
    }
    archive.json("identity.json", &about)?;
    // What the person allowed on this site. It means nothing on another one, so
    // it's there to be read, and an import leaves it out.
    archive.json(
        "connections.json",
        &json!({
            "connections": connections,
            "grants": statements(grants),
            "revocations": statements(revocations),
            "bot_teams": teams,
            "testing": testing,
        }),
    )?;

    let mut asset_bytes = 0;
    for folder in &assets.folders {
        job.wait(job.storage.list(folder, |key, size| {
            if assets.keys.contains(key) {
                asset_bytes += size;
            }
        }))?;
    }
    expect(asset_bytes);
    let mut index = Vec::new();
    for key in &assets.keys {
        if write_asset(job, key, &mut archive)? {
            index.push(json!({ "key": key, "mime": mime_of(key).unwrap_or(UNKNOWN) }));
        } else {
            warn!("Export {}: {key} is missing", job.transfer.local_id);
        }
    }
    archive.json("assets.json", &index)?;
    counts.insert("assets".to_owned(), index.len().into());

    let mut manifest = Manifest {
        format_version: 2,
        did: did.to_owned(),
        created_at: iso(chrono::Utc::now()),
        rotation_seq: rotations.len() as u64,
        counts,
        files: std::mem::take(&mut archive.files),
        unsigned: None,
        signature: None,
    };
    let signed = locked_key.is_some();
    let text = if signed {
        with_room(&manifest)?
    } else {
        manifest.unsigned = Some(true);
        serde_json::to_vec(&manifest)?
    };
    archive.finish(&text, signed)
}

/// The manifest without a signature, padded to a length that fits it with one.
/// A signature repeats all of the manifest as text.
pub(crate) fn with_room(manifest: &Manifest) -> Result<Vec<u8>> {
    let mut text = serde_json::to_vec(manifest)?;
    let payload = canonicalize(manifest).map_err(anyhow::Error::msg)?;
    let repeated = serde_json::to_vec(&payload)?.len();
    text.resize(text.len() + repeated + SIGNATURE_ROOM, b' ');
    Ok(text)
}

/// The rows of one person, as a range of ids: `$did!` sorts right after `$did`.
/// Needs `$table` and `$did`, and starts after `from` or at the first.
fn owned_by(from: &str) -> String {
    match from {
        "$did" => "type::thing($table, { created_by: $did, id: '' }..{ created_by: $did + '!', id: '' })",
        _ => "type::thing($table, { created_by: $did, id: $after }>..{ created_by: $did + '!', id: '' })",
    }
    .to_owned()
}

fn write_records(
    job: &Job,
    did: &str,
    name: &str,
    table: &str,
    archive: &mut Archive,
    assets: &mut Assets,
) -> Result<u64> {
    let only = match name {
        "stories" => "WHERE is_story = true",
        "uploads" => "WHERE is_story != true",
        _ => "",
    };
    let page = format!(
        "SELECT *, id.id AS local_id OMIT id, folder_id FROM {} {only} LIMIT {PAGE}",
        owned_by("$after")
    );
    let mut after = json!("");
    let mut n = 0;
    archive.write(b"[")?;
    loop {
        let rows = job.wait(
            job.db
                .rows(&page, json!({ "table": table, "did": did, "after": after })),
        )?;
        let last = rows.len() < PAGE;
        for mut row in rows {
            let fields: &mut Map<_, _> = row.as_object_mut().context("not a row")?;
            after = fields.remove("local_id").context("a row without an id")?;
            assets.collect(&row);
            if n > 0 {
                archive.write(b",")?;
            }
            archive.write(&serde_json::to_vec(
                &json!({ "local_id": after, "record": row }),
            )?)?;
            n += 1;
            job.advance(RECORD_WORK)?;
        }
        if last {
            break;
        }
    }
    archive.write(b"]")?;
    Ok(n)
}

fn write_asset(job: &Job, key: &str, archive: &mut Archive) -> Result<bool> {
    let Some(mut object) = job.wait(job.storage.open(key))? else {
        return Ok(false);
    };
    archive.start(&format!("assets/{key}"), Kind::Asset(object.size))?;
    while let Some(chunk) = job.wait(object.next())? {
        archive.write(&chunk)?;
        job.advance(chunk.len())?;
    }
    archive.end();
    Ok(true)
}

/// Only what was signed. What the site keeps next to it is its own.
fn statements(rows: &Value) -> Vec<&Value> {
    let rows = rows.as_array().into_iter().flatten();
    rows.map(|row| &row["statement"]).collect()
}

/// As it was signed: the two kinds of ID have a form of their own.
fn rotation(row: &Value) -> Value {
    if row["previous"].is_string() {
        return json!({
            "type": "syr.rotation/0.2",
            "did": row["did"],
            "seq": row["seq"],
            "previous": row["previous"],
            "root": row["new_root"],
            "pq_root": row["pq_root"],
            "rotated_at": row["rotated_at"],
            "signature": row["signature"],
            "pq_signature": row["pq_signature"],
        });
    }
    json!({
        "did": row["did"],
        "seq": row["seq"],
        "prevRoot": row["prev_root"],
        "newRoot": row["new_root"],
        "rotatedAt": row["rotated_at"],
        "signature": row["signature"],
    })
}

/// The account's key, locked with its password. Missing if the key is on the
/// person's own device.
fn locked_key(identity: &Value) -> Option<Value> {
    let field = |name: &str| identity[name].as_str().filter(|v| !v.is_empty());
    Some(json!({
        "salt": field("aegis_salt")?,
        "nonce": field("aegis_nonce")?,
        "ct": field("aegis_ct")?,
        "tag": field("aegis_tag")?,
        "kdf": {
            "mem": identity["aegis_kdf_mem"],
            "it": identity["aegis_kdf_it"],
            "par": identity["aegis_kdf_par"],
        },
    }))
}

struct Assets {
    base: String,
    /// Only the person's own files. Anyone can put any address in a post.
    folders: Vec<String>,
    keys: BTreeSet<String>,
}

impl Assets {
    fn collect(&mut self, row: &Value) {
        let single = [
            "url",
            "avatar_url",
            "banner_url",
            "thumbnail_url",
            "image_url",
        ];
        let urls = single
            .iter()
            .map(|field| &row[field])
            .chain(row["media_urls"].as_array().into_iter().flatten());
        for url in urls.filter_map(Value::as_str) {
            let key = url
                .split('?')
                .next()
                .and_then(|url| url.strip_prefix(&self.base))
                .filter(|key| {
                    let inside = |folder: &String| crate::storage::is_inside(folder, key);
                    self.folders.iter().any(inside)
                });
            if let Some(key) = key {
                self.keys.insert(key.to_owned());
            }
        }
        // A story for friends has no address, only a place in the storage.
        let inside = |key: &&str| {
            self.folders
                .iter()
                .any(|f| crate::storage::is_inside(f, key))
        };
        if let Some(key) = row["key"].as_str().filter(inside) {
            self.keys.insert(key.to_owned());
        }
    }
}

pub const UNKNOWN: &str = "application/octet-stream";

pub fn mime_of(key: &str) -> Option<&'static str> {
    let (_, extension) = key.rsplit_once('.')?;
    Some(match extension.to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "svg" => "image/svg+xml",
        _ => return None,
    })
}

pub(crate) enum Kind {
    Json,
    /// Mostly images and videos, which don't get smaller. Its size.
    Asset(u64),
}

/// A zip being written, and the hash of each file in it.
pub(crate) struct Archive {
    zip: ZipWriter<BufWriter<File>>,
    pub(crate) files: BTreeMap<String, String>,
    current: (String, Sha256),
}

impl Archive {
    pub(crate) fn new(file: File) -> Self {
        Self {
            zip: ZipWriter::new(BufWriter::with_capacity(256 * 1024, file)),
            files: BTreeMap::new(),
            current: Default::default(),
        }
    }

    pub(crate) fn start(&mut self, name: &str, kind: Kind) -> Result<()> {
        let options = SimpleFileOptions::default();
        let options = match kind {
            Kind::Json => options.compression_method(CompressionMethod::Deflated),
            Kind::Asset(size) => options
                .compression_method(CompressionMethod::Stored)
                .large_file(size >= u32::MAX.into()),
        };
        self.zip.start_file(name, options)?;
        self.current = (name.to_owned(), Sha256::new());
        Ok(())
    }

    pub(crate) fn write(&mut self, bytes: &[u8]) -> Result<()> {
        self.current.1.update(bytes);
        Ok(self.zip.write_all(bytes)?)
    }

    pub(crate) fn end(&mut self) {
        let (name, hash) = std::mem::take(&mut self.current);
        self.files.insert(name, hex::encode(hash.finalize()));
    }

    pub(crate) fn json(&mut self, name: &str, value: &impl Serialize) -> Result<()> {
        self.start(name, Kind::Json)?;
        self.write(&serde_json::to_vec(value)?)?;
        self.end();
        Ok(())
    }

    /// Add the manifest, and say where it is so it can be replaced in place.
    pub(crate) fn finish(mut self, manifest: &[u8], signed: bool) -> Result<Value> {
        self.start(MANIFEST, Kind::Asset(manifest.len() as u64))?;
        self.write(manifest)?;
        let file = self.zip.finish()?.into_inner()?;
        let mut zip = ZipArchive::new(std::io::BufReader::new(file))?;
        let entry = zip.by_name(MANIFEST)?;
        // Where the format keeps the CRC-32 in each of the two headers.
        let crc_offsets = [entry.header_start() + 14, entry.central_header_start() + 16];
        Ok(json!({
            "manifest_start": entry.header_start(),
            "manifest_data": entry.data_start().context("no manifest")?,
            "manifest_len": manifest.len(),
            "crc_offsets": crc_offsets,
            "signed": signed,
        }))
    }
}
