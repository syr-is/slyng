//! Syr crypto core: Ed25519 keys, multibase encoding, signing, canonicalization.

pub mod canonical;
pub mod encoding;
pub mod identity;
pub mod keys;
pub mod pq;
pub mod rotation;

pub use canonical::canonicalize;
pub use encoding::{
    decode_multibase, decode_private_key, decode_public_key, derive_did, encode_multibase,
    encode_private_key, ED25519_MULTICODEC_PREFIX, ED25519_PRIV_MULTICODEC_PREFIX,
};
pub use identity::{
    create_genesis, create_moved, create_root_rotation, current_root, did_from_genesis,
    is_hash_did, verify_by_root, verify_moved, verify_root_rotations, CurrentRoot, GenesisRecord,
    MovedStatement, RootRotation,
};
pub use keys::{
    constant_time_equal, derive_public_key_from_seed, generate_device_keypair,
    generate_root_keypair, sign, verify,
};
pub use pq::{pq_public_key, sign_root, verify_root, RootSignature};
pub use rotation::{
    create_rotation_statement, encode_root_multibase, genesis_key_from_did, genesis_root_multibase,
    verify_rotation_chain, RotationStatement,
};
