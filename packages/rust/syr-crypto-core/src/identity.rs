//! Identities whose ID is the hash of a record with both root keys, and what
//! happens to them later: new root keys, and the move from an older ID.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::DateTime;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::{
    canonical::canonicalize,
    encoding::{decode_multibase, decode_public_key, encode_multibase},
    keys::{derive_public_key_from_seed, sign, verify},
    pq::{
        decode_pq_public_key, encode_pq_public_key, pq_public_key, sign_root, verify_root,
        RootSignature,
    },
    rotation::{encode_root_multibase, verify_rotation_chain, RotationStatement},
};

pub const GENESIS_TYPE: &str = "syr.genesis/0.1";
pub const ROTATION_TYPE: &str = "syr.rotation/0.2";
pub const MOVED_TYPE: &str = "syr.moved/0.1";
/// SHA-256 as a multihash: the kind and the length.
pub const SHA256_MULTIHASH_PREFIX: [u8; 2] = [0x12, 0x20];
/// More than anyone needs, and few enough to check quickly.
const MAX_ROTATIONS: usize = 100;

/// The ID is the hash of this record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GenesisRecord {
    #[serde(rename = "type")]
    pub kind: String,
    pub root: String,
    pub pq_root: String,
    /// Kept free for the fingerprint of a backup key.
    pub next: Option<String>,
    pub created_at: String,
    pub nonce: String,
}

/// A new pair of root keys, announced by the pair before.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RootRotation {
    #[serde(rename = "type")]
    pub kind: String,
    pub did: String,
    pub seq: u32,
    /// The ID of the rotation before, or of the genesis record.
    pub previous: String,
    pub root: String,
    pub pq_root: String,
    pub rotated_at: String,
    pub signature: String,
    pub pq_signature: String,
}

/// An older ID says where it went. Its own key signs, which is all it has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MovedStatement {
    #[serde(rename = "type")]
    pub kind: String,
    pub did: String,
    pub to: String,
    pub moved_at: String,
    pub signature: String,
}

/// The root keys that count now. Without `pq_root`, it is an older ID.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CurrentRoot {
    pub root: String,
    pub pq_root: Option<String>,
    pub seq: u32,
}

/// The canonical text, without the signatures.
fn unsigned_text(statement: &impl Serialize) -> Result<String, String> {
    let value = serde_json::to_value(statement).map_err(|e| e.to_string())?;
    let mut map = value.as_object().ok_or("Expected an object.")?.clone();
    map.remove("signature");
    map.remove("pq_signature");
    canonicalize(&map)
}

fn statement_id(text: &str) -> String {
    format!("sha256-{}", URL_SAFE_NO_PAD.encode(Sha256::digest(text)))
}

/// Both keys, if they are written in the one way that is allowed.
fn read_roots(root: &str, pq_root: &str) -> Result<([u8; 32], Vec<u8>), String> {
    let first = decode_public_key(root)?;
    let second = decode_pq_public_key(pq_root)?;
    if encode_root_multibase(&first) != root || encode_pq_public_key(&second) != pq_root {
        return Err("A root key isn't written the usual way.".to_string());
    }
    Ok((first, second))
}

/// Does this ID contain a hash, and not a key?
pub fn is_hash_did(did: &str) -> bool {
    did.strip_prefix("did:syr:").is_some_and(|id| {
        decode_multibase(id).is_ok_and(|bytes| {
            bytes.len() == 34
                && bytes.starts_with(&SHA256_MULTIHASH_PREFIX)
                && encode_multibase(&bytes) == id
        })
    })
}

pub fn create_genesis(
    seed: &[u8; 32],
    created_at: &str,
    nonce: &str,
) -> Result<GenesisRecord, String> {
    DateTime::parse_from_rfc3339(created_at).map_err(|e| e.to_string())?;
    if !(16..=64).contains(&nonce.len()) {
        return Err("The nonce needs 16 to 64 characters.".to_string());
    }
    Ok(GenesisRecord {
        kind: GENESIS_TYPE.to_string(),
        root: encode_root_multibase(&derive_public_key_from_seed(seed)),
        pq_root: encode_pq_public_key(&pq_public_key(seed)),
        next: None,
        created_at: created_at.to_string(),
        nonce: nonce.to_string(),
    })
}

pub fn did_from_genesis(genesis: &GenesisRecord) -> Result<String, String> {
    let text = unsigned_text(genesis)?;
    let hash = Sha256::digest(text);
    let id = encode_multibase(&[&SHA256_MULTIHASH_PREFIX[..], &hash[..]].concat());
    Ok(format!("did:syr:{id}"))
}

/// Announce the keys of `new_seed`, signed with those of `seed`.
pub fn create_root_rotation(
    genesis: &GenesisRecord,
    rotations: &[RootRotation],
    new_seed: &[u8; 32],
    seed: &[u8; 32],
    rotated_at: &str,
) -> Result<RootRotation, String> {
    let did = did_from_genesis(genesis)?;
    let previous = match rotations.last() {
        Some(last) => statement_id(&unsigned_text(last)?),
        None => statement_id(&unsigned_text(genesis)?),
    };
    let mut rotation = RootRotation {
        kind: ROTATION_TYPE.to_string(),
        did: did.clone(),
        seq: rotations.len() as u32 + 1,
        previous,
        root: encode_root_multibase(&derive_public_key_from_seed(new_seed)),
        pq_root: encode_pq_public_key(&pq_public_key(new_seed)),
        rotated_at: rotated_at.to_string(),
        signature: String::new(),
        pq_signature: String::new(),
    };
    let signed = sign_root(unsigned_text(&rotation)?.as_bytes(), seed)?;
    rotation.signature = signed.signature;
    rotation.pq_signature = signed.pq_signature;
    let all = [rotations, std::slice::from_ref(&rotation)].concat();
    verify_root_rotations(&did, genesis, &all)?;
    Ok(rotation)
}

/// From the record behind the ID to the keys that count now.
pub fn verify_root_rotations(
    did: &str,
    genesis: &GenesisRecord,
    rotations: &[RootRotation],
) -> Result<CurrentRoot, String> {
    if genesis.kind != GENESIS_TYPE || genesis.next.is_some() {
        return Err("Unknown kind of identity record.".to_string());
    }
    if did_from_genesis(genesis)? != did {
        return Err("The record doesn't belong to this ID.".to_string());
    }
    if rotations.len() > MAX_ROTATIONS {
        return Err("Too many root keys.".to_string());
    }
    let mut keys = read_roots(&genesis.root, &genesis.pq_root)?;
    let mut previous = statement_id(&unsigned_text(genesis)?);
    let mut at = DateTime::parse_from_rfc3339(&genesis.created_at).map_err(|e| e.to_string())?;
    let mut current = CurrentRoot {
        root: genesis.root.clone(),
        pq_root: Some(genesis.pq_root.clone()),
        seq: 0,
    };
    for (i, rotation) in rotations.iter().enumerate() {
        let seq = i as u32 + 1;
        if rotation.kind != ROTATION_TYPE
            || rotation.did != did
            || rotation.seq != seq
            || rotation.previous != previous
        {
            return Err(format!("Root key {seq} doesn't follow the one before."));
        }
        let text = unsigned_text(rotation)?;
        let signed = RootSignature {
            signature: rotation.signature.clone(),
            pq_signature: rotation.pq_signature.clone(),
        };
        if !verify_root(text.as_bytes(), &signed, &keys.0, &keys.1) {
            return Err(format!("Root key {seq} isn't signed by the one before."));
        }
        let then = DateTime::parse_from_rfc3339(&rotation.rotated_at).map_err(|e| e.to_string())?;
        if then < at {
            return Err(format!("Root key {seq} is older than the one before."));
        }
        at = then;
        keys = read_roots(&rotation.root, &rotation.pq_root)?;
        previous = statement_id(&text);
        current = CurrentRoot {
            root: rotation.root.clone(),
            pq_root: Some(rotation.pq_root.clone()),
            seq,
        };
    }
    Ok(current)
}

/// The keys that count now, for either kind of ID. `rotations` is what the home
/// published, as JSON. An ID with a hash is never accepted without its record.
pub fn current_root(
    did: &str,
    genesis: Option<&str>,
    rotations: &str,
) -> Result<CurrentRoot, String> {
    if is_hash_did(did) {
        let genesis = genesis.ok_or("The record behind this ID is missing.")?;
        let genesis = serde_json::from_str(genesis).map_err(|e| e.to_string())?;
        let rotations: Vec<RootRotation> =
            serde_json::from_str(rotations).map_err(|e| e.to_string())?;
        return verify_root_rotations(did, &genesis, &rotations);
    }
    let rotations: Vec<RotationStatement> =
        serde_json::from_str(rotations).map_err(|e| e.to_string())?;
    let key = verify_rotation_chain(did, &rotations)?;
    Ok(CurrentRoot {
        root: encode_root_multibase(&key),
        pq_root: None,
        seq: rotations.len() as u32,
    })
}

/// Did the current root key sign this? An identity with two needs both.
pub fn verify_by_root(
    payload: &[u8],
    signature: &str,
    pq_signature: Option<&str>,
    by: &CurrentRoot,
) -> bool {
    let Ok(root) = decode_public_key(&by.root) else {
        return false;
    };
    match (&by.pq_root, pq_signature) {
        (None, _) => decode_multibase(signature).is_ok_and(|s| verify(payload, &s, &root)),
        (Some(_), None) => false,
        (Some(pq_root), Some(pq_signature)) => decode_pq_public_key(pq_root).is_ok_and(|pq_root| {
            let signed = RootSignature {
                signature: signature.to_string(),
                pq_signature: pq_signature.to_string(),
            };
            verify_root(payload, &signed, &root, &pq_root)
        }),
    }
}

/// `seed` is the current root key of the older ID.
pub fn create_moved(
    did: &str,
    to: &str,
    moved_at: &str,
    seed: &[u8; 32],
) -> Result<MovedStatement, String> {
    let mut moved = MovedStatement {
        kind: MOVED_TYPE.to_string(),
        did: did.to_string(),
        to: to.to_string(),
        moved_at: moved_at.to_string(),
        signature: String::new(),
    };
    let text = unsigned_text(&moved)?;
    moved.signature = encode_multibase(&sign(text.as_bytes(), seed)?);
    Ok(moved)
}

/// `root` is the current root key of the older ID.
pub fn verify_moved(moved: &MovedStatement, root: &CurrentRoot) -> bool {
    moved.kind == MOVED_TYPE
        && !is_hash_did(&moved.did)
        && is_hash_did(&moved.to)
        && root.pq_root.is_none()
        && unsigned_text(moved)
            .is_ok_and(|text| verify_by_root(text.as_bytes(), &moved.signature, None, root))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{encoding::derive_did, keys::generate_root_keypair};

    const NONCE: &str = "Z2VuZXNpcy1ub25jZS0x";
    const START: &str = "2027-01-01T10:00:00Z";

    fn json(value: &impl Serialize) -> String {
        serde_json::to_string(value).unwrap()
    }

    #[test]
    fn the_id_never_changes() {
        let genesis = create_genesis(&[7; 32], START, NONCE).unwrap();
        assert_eq!(
            did_from_genesis(&genesis).unwrap(),
            "did:syr:zQmZsoab1bSUqPu6mQxCygjEuvKXsscXgR4PZM6XwuSbLjM"
        );
    }

    #[test]
    fn tells_the_kinds_of_ids_apart() {
        let (root, seed) = generate_root_keypair();
        let did = did_from_genesis(&create_genesis(&seed, START, NONCE).unwrap()).unwrap();
        assert!(did.starts_with("did:syr:zQm"));
        assert!(is_hash_did(&did));
        assert!(!is_hash_did(&derive_did(&root)));
        assert!(!is_hash_did(&did[..did.len() - 1]));
        assert!(crate::rotation::genesis_key_from_did(&did).is_err());
    }

    #[test]
    fn follows_new_root_keys() {
        let seeds: Vec<[u8; 32]> = (0..3).map(|_| generate_root_keypair().1).collect();
        let genesis = create_genesis(&seeds[0], START, NONCE).unwrap();
        let did = did_from_genesis(&genesis).unwrap();
        let one = create_root_rotation(&genesis, &[], &seeds[1], &seeds[0], "2027-01-02T00:00:00Z")
            .unwrap();
        let two = create_root_rotation(
            &genesis,
            std::slice::from_ref(&one),
            &seeds[2],
            &seeds[1],
            "2027-01-03T00:00:00Z",
        )
        .unwrap();
        let root = |list: &[&RootRotation]| current_root(&did, Some(&json(&genesis)), &json(&list));
        let now = root(&[&one, &two]).unwrap();
        assert_eq!((now.seq, &now.root), (2, &two.root));
        assert_eq!(root(&[]).unwrap().root, genesis.root);

        // Left out, swapped, signed by the wrong key, or with one signature changed.
        assert!(root(&[&two]).is_err());
        assert!(root(&[&two, &one]).is_err());
        let list = std::slice::from_ref(&one);
        assert!(create_root_rotation(&genesis, list, &seeds[2], &seeds[0], START).is_err());
        let mut forged = one.clone();
        forged.pq_signature = two.pq_signature.clone();
        assert!(root(&[&forged]).is_err());
        let mut earlier = one.clone();
        earlier.rotated_at = "2026-01-01T00:00:00Z".to_string();
        assert!(root(&[&earlier]).is_err());
        let extra = json(&[&one]).replacen('{', "{\"admin\":true,", 1);
        assert!(current_root(&did, Some(&json(&genesis)), &extra).is_err());

        let text = b"approve";
        let signed = sign_root(text, &seeds[2]).unwrap();
        let old = sign_root(text, &seeds[1]).unwrap();
        assert!(verify_by_root(
            text,
            &signed.signature,
            Some(&signed.pq_signature),
            &now
        ));
        assert!(!verify_by_root(text, &signed.signature, None, &now));
        assert!(!verify_by_root(
            text,
            &old.signature,
            Some(&old.pq_signature),
            &now
        ));
    }

    #[test]
    fn needs_the_right_record() {
        let genesis = create_genesis(&[1; 32], START, NONCE).unwrap();
        let did = did_from_genesis(&genesis).unwrap();
        assert!(current_root(&did, None, "[]").is_err());
        let other = create_genesis(&[2; 32], START, NONCE).unwrap();
        assert!(current_root(&did, Some(&json(&other)), "[]").is_err());
        let extra = json(&genesis).replacen('{', "{\"admin\":true,", 1);
        assert!(current_root(&did, Some(&extra), "[]").is_err());
        let mut backup = genesis.clone();
        backup.next = Some("sha256-x".to_string());
        let its_did = did_from_genesis(&backup).unwrap();
        assert!(current_root(&its_did, Some(&json(&backup)), "[]").is_err());
    }

    #[test]
    fn older_ids_still_work_and_can_move() {
        let (key, seed) = generate_root_keypair();
        let did = derive_did(&key);
        let root = current_root(&did, None, "[]").unwrap();
        assert!(root.pq_root.is_none());
        let to = did_from_genesis(&create_genesis(&seed, START, NONCE).unwrap()).unwrap();
        let moved = create_moved(&did, &to, START, &seed).unwrap();
        assert!(verify_moved(&moved, &root));
        let elsewhere = did_from_genesis(&create_genesis(&[9; 32], START, NONCE).unwrap()).unwrap();
        assert!(!verify_moved(
            &MovedStatement {
                to: elsewhere,
                ..moved.clone()
            },
            &root
        ));
        let stranger = create_moved(&did, &to, START, &[9; 32]).unwrap();
        assert!(!verify_moved(&stranger, &root));
    }
}
