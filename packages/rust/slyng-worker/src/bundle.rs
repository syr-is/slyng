//! The account file: a zip of JSON records and assets, with a `manifest.json`
//! that lists the SHA-256 of everything else and is signed by the account's key.
//!
//! A file that comes in can hold anything. Nothing it says about its own sizes
//! is trusted, and nothing in it is used before all of it has been checked.

use crate::{refuse, Refused};
use anyhow::Result;
use serde::{
    de::{Error as _, SeqAccess, Visitor},
    Deserialize, Deserializer, Serialize,
};
use serde_json::{Number, Value};
use sha2::{Digest, Sha256};
use std::{
    cell::Cell,
    collections::BTreeMap,
    fs::File,
    io::{self, BufReader, Read, Seek, SeekFrom},
    rc::Rc,
};
use syr_crypto_core::{
    canonicalize, decode_multibase, derive_did, encode_root_multibase, genesis_key_from_did,
    verify, verify_rotation_chain, RotationStatement,
};
use zip::{result::ZipError, ZipArchive};

pub const MANIFEST: &str = "manifest.json";

/// Where each kind of record is kept: its name in `counts`, and the table.
pub const RECORDS: [(&str, &str); 8] = [
    ("posts", "post"),
    ("stories", "library_upload"),
    ("uploads", "library_upload"),
    ("emojis", "emoji"),
    ("gifs", "gif"),
    ("comments", "comment"),
    ("reactions", "reaction"),
    ("follows", "user_follow"),
];

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Manifest {
    pub format_version: u32,
    pub did: String,
    pub created_at: String,
    pub rotation_seq: u64,
    pub counts: BTreeMap<String, Number>,
    pub files: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unsigned: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signature: Option<Signature>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Signature {
    pub signed_payload_json: String,
    pub signature: String,
    pub signing_key: String,
}

/// From before keys could be replaced: one digest over everything.
#[derive(Deserialize)]
struct ManifestV1 {
    did: String,
    content_digest: String,
}

pub struct Limits {
    pub entries: usize,
    /// All files together, unpacked.
    pub unpacked: u64,
    /// One JSON file, unpacked.
    pub json: u64,
}

/// JSON that is read whole. Even a manifest of the most files allowed fits.
const MANIFEST_MAX: u64 = 100 * 1024 * 1024;
const SMALL_JSON_MAX: u64 = 1024 * 1024;
/// The database takes less than this at once, so nothing real is bigger.
const ITEM_MAX: u64 = 8 * 1024 * 1024;
/// The list of contents is held in memory. 200000 of our own names fit.
const INDEX_MAX: u64 = 48 * 1024 * 1024;

const DAMAGED: &str = "This file is damaged or was changed after it was exported.";
const TOO_BIG: &str = "This file is too big when unpacked.";

/// Reports bytes worked through, and fails once the job should stop.
pub type Advance<'a> = &'a dyn Fn(usize) -> Result<()>;

pub struct Bundle {
    pub did: String,
    pub verification: &'static str,
    /// The account's key when the file was made, by the rotations in the file.
    pub root_key: [u8; 32],
    pub rotations: Vec<RotationStatement>,
    pub identity: Value,
    contents: Contents,
}

impl Bundle {
    /// Open a file and check all of it. `opened` hears how much there is to read.
    pub fn check(
        file: File,
        limits: &Limits,
        opened: impl FnOnce(u64),
        advance: Advance,
    ) -> Result<Self> {
        let mut contents = Contents::open(file, limits.entries)?;
        opened(contents.declared_size().min(limits.unpacked));

        let Some(manifest) = contents.read(MANIFEST, MANIFEST_MAX)? else {
            return refuse("This is not an account file: its manifest is missing.");
        };
        #[derive(Deserialize)]
        struct Version {
            format_version: Option<Number>,
            version: Option<Number>,
        }
        let version: Version = parse(&manifest)?;
        if version.format_version.is_none() && version.version == Some(1.into()) {
            return Self::check_v1(contents, parse(&manifest)?, limits, advance);
        }
        let manifest: Manifest = parse(&manifest)?;
        if manifest.format_version != 2 {
            return refuse("This file was made by a newer version. Update this server first.");
        }
        let genesis = key_of(&manifest.did)?;

        let mut listed: BTreeMap<_, _> = manifest.files.iter().collect();
        let mut left = limits.unpacked;
        for index in 0..contents.zip.len() {
            let name = contents.name(index)?;
            if name == MANIFEST {
                continue;
            }
            let mut hash = Sha256::new();
            contents.pump(index, &name, limits, &mut left, advance, |b| hash.update(b))?;
            // Nothing added, nothing changed, and below, nothing missing.
            if listed.remove(&name) != Some(&hex::encode(hash.finalize())) {
                return refuse(DAMAGED);
            }
        }
        if !listed.is_empty() {
            return refuse(DAMAGED);
        }

        let identity = contents.small_json("identity.json")?;
        let rotations: Vec<RotationStatement> = match identity.get("rotation_chain") {
            Some(chain @ Value::Array(_)) => match serde_json::from_value(chain.clone()) {
                Ok(chain) => chain,
                Err(_) => return refuse(DAMAGED),
            },
            _ => vec![],
        };
        let root_key = if rotations.is_empty() {
            genesis
        } else {
            verify_rotation_chain(&manifest.did, &rotations)
                .map_err(|_| Refused("The key history in this file does not add up.".into()))?
        };

        // One or the other, so that a signature can't just be taken off.
        let verification = match (&manifest.signature, manifest.unsigned) {
            (Some(signature), None) => {
                check_signature(&manifest, signature, &root_key)?;
                "signed"
            }
            // Whoever has the key in the file could have signed it.
            (None, Some(true)) if !identity["aegis"]["ct"].is_string() => "unsigned",
            _ => return refuse("This file has no valid signature."),
        };
        Ok(Self {
            did: manifest.did,
            verification,
            root_key,
            rotations,
            identity,
            contents,
        })
    }

    /// Old files prove they are undamaged, but not who made them.
    fn check_v1(
        mut contents: Contents,
        manifest: ManifestV1,
        limits: &Limits,
        advance: Advance,
    ) -> Result<Self> {
        let root_key = key_of(&manifest.did)?;
        let mut names = (0..contents.zip.len())
            .map(|index| Ok((contents.name(index)?, index)))
            .collect::<Result<Vec<_>>>()?;
        // The order JavaScript sorts in.
        names.sort_by(|(a, _), (b, _)| a.encode_utf16().cmp(b.encode_utf16()));

        let mut digest = Sha256::new();
        let mut left = limits.unpacked;
        for (name, index) in &names {
            if name == MANIFEST || name == "export.sig" {
                continue;
            }
            let declared = contents.zip.by_index(*index).map_or(0, |f| f.size());
            let Ok(size) = u32::try_from(declared) else {
                return refuse(TOO_BIG);
            };
            digest.update((name.len() as u32).to_be_bytes());
            digest.update(size.to_be_bytes());
            digest.update(name);
            let read = contents.pump(*index, name, limits, &mut left, advance, |b| {
                digest.update(b)
            })?;
            if read != declared {
                return refuse(DAMAGED);
            }
        }
        if hex::encode(digest.finalize()) != manifest.content_digest {
            return refuse(DAMAGED);
        }
        let identity = contents.small_json("identity.json")?;
        Ok(Self {
            did: manifest.did,
            verification: "legacy-unverified",
            root_key,
            rotations: vec![],
            identity,
            contents,
        })
    }

    pub fn root_multibase(&self) -> String {
        encode_root_multibase(&self.root_key)
    }

    /// `Null` when the file isn't there.
    pub fn small_json(&mut self, name: &str) -> Result<Value> {
        self.contents.small_json(name)
    }

    /// Hand over the items of a JSON list one at a time, with their size in the file.
    pub fn items(&mut self, name: &str, each: impl FnMut(Value, u64) -> Result<()>) -> Result<()> {
        match self.file(name)? {
            Some(file) => items(file, each),
            None => Ok(()),
        }
    }

    pub fn file(&mut self, name: &str) -> Result<Option<impl Read + '_>> {
        self.contents.file(name)
    }
}

fn key_of(did: &str) -> Result<[u8; 32]> {
    match genesis_key_from_did(did) {
        // The DID becomes part of storage keys, so only its one proper spelling will do.
        Ok(key) if derive_did(&key) == did => Ok(key),
        _ => refuse("The account in this file is not valid."),
    }
}

fn check_signature(manifest: &Manifest, signature: &Signature, root_key: &[u8; 32]) -> Result<()> {
    let signed = Manifest {
        signature: None,
        ..manifest.clone()
    };
    let payload = canonicalize(&signed).map_err(anyhow::Error::msg)?;
    let valid = signature.signing_key == encode_root_multibase(root_key)
        && signature.signed_payload_json == payload
        && decode_multibase(&signature.signature)
            .is_ok_and(|bytes| verify(payload.as_bytes(), &bytes, root_key));
    if valid {
        Ok(())
    } else {
        refuse("The signature in this file does not match its contents.")
    }
}

fn parse<T: for<'a> Deserialize<'a>>(bytes: &[u8]) -> Result<T> {
    serde_json::from_slice(bytes).or_else(|_| refuse(DAMAGED))
}

struct Contents {
    zip: ZipArchive<Guarded>,
}

/// Stops reading at a limit while the archive is opened, because its list of
/// contents can claim to be as long as the file.
struct Guarded {
    file: BufReader<File>,
    left: Rc<Cell<u64>>,
}

impl Read for Guarded {
    fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
        let n = self.file.read(to)?;
        let left = self.left.get().checked_sub(n as u64);
        self.left
            .set(left.ok_or_else(|| io::Error::other("too many entries"))?);
        Ok(n)
    }
}

impl Seek for Guarded {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        self.file.seek(to)
    }
}

impl Contents {
    fn open(file: File, max_entries: usize) -> Result<Self> {
        let left = Rc::new(Cell::new(INDEX_MAX));
        let guarded = Guarded {
            file: BufReader::new(file),
            left: left.clone(),
        };
        let Ok(zip) = ZipArchive::new(guarded) else {
            return refuse("This is not an account file, or it is damaged.");
        };
        if zip.len() > max_entries {
            return refuse("There are too many files in this file.");
        }
        // From here on it's the unpacked bytes that count.
        left.set(u64::MAX);
        Ok(Self { zip })
    }

    fn declared_size(&self) -> u64 {
        let size = self.zip.decompressed_size().unwrap_or(0);
        size.try_into().unwrap_or(u64::MAX)
    }

    fn name(&self, index: usize) -> Result<String> {
        match self.zip.name_for_index(index) {
            Some(Ok(name)) => Ok(name.into_owned()),
            _ => refuse(DAMAGED),
        }
    }

    /// Read a file through `sink` and return its real size.
    fn pump(
        &mut self,
        index: usize,
        name: &str,
        limits: &Limits,
        left: &mut u64,
        advance: Advance,
        mut sink: impl FnMut(&[u8]),
    ) -> Result<u64> {
        let Ok(mut file) = self.zip.by_index(index) else {
            return refuse(DAMAGED);
        };
        let json = name.ends_with(".json") && !name.starts_with("assets/");
        let mut buffer = [0; 64 * 1024];
        let mut size = 0;
        loop {
            let Ok(n) = file.read(&mut buffer) else {
                return refuse(DAMAGED);
            };
            if n == 0 {
                return Ok(size);
            }
            size += n as u64;
            if n as u64 > *left || (json && size > limits.json) {
                return refuse(TOO_BIG);
            }
            *left -= n as u64;
            sink(&buffer[..n]);
            advance(n)?;
        }
    }

    fn file(&mut self, name: &str) -> Result<Option<impl Read + '_>> {
        match self.zip.by_name(name) {
            Ok(file) => Ok(Some(file)),
            Err(ZipError::FileNotFound) => Ok(None),
            Err(_) => refuse(DAMAGED),
        }
    }

    fn read(&mut self, name: &str, max: u64) -> Result<Option<Vec<u8>>> {
        let Some(file) = self.file(name)? else {
            return Ok(None);
        };
        let mut bytes = Vec::new();
        if file.take(max + 1).read_to_end(&mut bytes).is_err() {
            return refuse(DAMAGED);
        }
        if bytes.len() as u64 > max {
            return refuse(TOO_BIG);
        }
        Ok(Some(bytes))
    }

    fn small_json(&mut self, name: &str) -> Result<Value> {
        match self.read(name, SMALL_JSON_MAX)? {
            Some(bytes) => parse(&bytes),
            None => Ok(Value::Null),
        }
    }
}

/// Counts what one item takes, so that a huge one is never held in memory.
struct Metered<R> {
    from: R,
    item: Rc<Cell<u64>>,
}

impl<R: Read> Read for Metered<R> {
    fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
        let n = self.from.read(to)?;
        self.item.set(self.item.get() + n as u64);
        if self.item.get() > ITEM_MAX {
            return Err(io::Error::other("too big"));
        }
        Ok(n)
    }
}

struct Items<'a, F> {
    each: F,
    item: Rc<Cell<u64>>,
    /// Serde only carries text, so an error of `each` leaves this way.
    failed: &'a mut Option<anyhow::Error>,
}

impl<'de, F: FnMut(Value, u64) -> Result<()>> Visitor<'de> for Items<'_, F> {
    type Value = ();
    fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("a list")
    }
    fn visit_seq<A: SeqAccess<'de>>(mut self, mut list: A) -> Result<(), A::Error> {
        while let Some(item) = list.next_element()? {
            if let Err(e) = (self.each)(item, self.item.take()) {
                *self.failed = Some(e);
                return Err(A::Error::custom("stopped"));
            }
        }
        Ok(())
    }
}

fn items(from: impl Read, each: impl FnMut(Value, u64) -> Result<()>) -> Result<()> {
    let item = Rc::new(Cell::new(0));
    let mut failed = None;
    let mut json = serde_json::Deserializer::from_reader(Metered {
        from: BufReader::new(from),
        item: item.clone(),
    });
    let read = json.deserialize_seq(Items {
        each,
        item,
        failed: &mut failed,
    });
    match (failed, read) {
        (Some(e), _) => Err(e),
        (None, Ok(())) => Ok(()),
        (None, Err(e)) if e.is_io() => refuse("One of the records in this file is too big."),
        (None, Err(_)) => refuse(DAMAGED),
    }
}
