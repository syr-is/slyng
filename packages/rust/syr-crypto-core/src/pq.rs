//! The second root key: ML-DSA-65 (FIPS 204), calculated from the seed of the
//! first. A quantum computer can get an Ed25519 private scalar out of a public
//! key, but not the seed, which is only ever hashed.
//!
//! What `derive_pq_seed` returns can never change: accounts don't store it.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use hkdf::Hkdf;
use ml_dsa::{signature::Keypair, MlDsa65, SigningKey, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use zeroize::Zeroizing;

use crate::{
    encoding::{decode_multibase, encode_multibase},
    keys,
};

/// Multicodec prefix for ML-DSA-65 public keys. varint 0x1211 = [0x91, 0x24]
pub const ML_DSA_65_MULTICODEC_PREFIX: [u8; 2] = [0x91, 0x24];
pub const PQ_PUBLIC_KEY_LEN: usize = 1952;
pub const PQ_SIGNATURE_LEN: usize = 3309;

const SEED_INFO: &[u8] = b"syr root ml-dsa-65 v1";
const CONTEXT: &[u8] = b"syr/0.1";

/// Both signatures of a root key. Neither counts without the other.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RootSignature {
    /// Ed25519, multibase base58btc.
    pub signature: String,
    /// ML-DSA-65, multibase base64url.
    pub pq_signature: String,
}

pub fn derive_pq_seed(seed: &[u8; 32]) -> Zeroizing<[u8; 32]> {
    let mut out = Zeroizing::new([0u8; 32]);
    Hkdf::<Sha256>::new(None, seed)
        .expand(SEED_INFO, out.as_mut())
        .expect("32 bytes is a valid length");
    out
}

fn signing_key(seed: &[u8; 32]) -> SigningKey<MlDsa65> {
    let derived = derive_pq_seed(seed);
    let xi = Zeroizing::new(ml_dsa::Seed::from(*derived));
    SigningKey::from_seed(&xi)
}

/// The public half of the second key that belongs to this root seed.
pub fn pq_public_key(seed: &[u8; 32]) -> Vec<u8> {
    signing_key(seed).verifying_key().encode().to_vec()
}

pub fn pq_sign(payload: &[u8], seed: &[u8; 32]) -> Result<Vec<u8>, String> {
    signing_key(seed)
        .expanded_key()
        .sign_deterministic(payload, CONTEXT)
        .map(|s| s.encode().to_vec())
        .map_err(|e| e.to_string())
}

pub fn pq_verify(payload: &[u8], signature: &[u8], public_key: &[u8]) -> bool {
    let (Ok(key), Ok(sig)) = (public_key.try_into(), signature.try_into()) else {
        return false;
    };
    let Some(sig) = ml_dsa::Signature::<MlDsa65>::decode(&sig) else {
        return false;
    };
    VerifyingKey::<MlDsa65>::decode(&key).verify_with_context(payload, CONTEXT, &sig)
}

/// Multibase base64url. Base58 takes far too long for thousands of bytes.
fn encode_long(bytes: &[u8]) -> String {
    format!("u{}", URL_SAFE_NO_PAD.encode(bytes))
}

fn decode_long(encoded: &str, expected: usize) -> Result<Vec<u8>, String> {
    let text = encoded
        .strip_prefix('u')
        .ok_or("Expected multibase base64url, which starts with 'u'.")?;
    if text.len() != (expected * 4).div_ceil(3) {
        return Err("Wrong length for this kind of key or signature.".to_string());
    }
    URL_SAFE_NO_PAD.decode(text).map_err(|e| e.to_string())
}

pub fn encode_pq_public_key(key: &[u8]) -> String {
    encode_long(&[&ML_DSA_65_MULTICODEC_PREFIX[..], key].concat())
}

pub fn decode_pq_public_key(encoded: &str) -> Result<Vec<u8>, String> {
    let bytes = decode_long(encoded, PQ_PUBLIC_KEY_LEN + 2)?;
    bytes
        .strip_prefix(&ML_DSA_65_MULTICODEC_PREFIX[..])
        .map(<[u8]>::to_vec)
        .ok_or_else(|| "Not an ML-DSA-65 public key.".to_string())
}

/// Sign with both root keys.
pub fn sign_root(payload: &[u8], seed: &[u8; 32]) -> Result<RootSignature, String> {
    Ok(RootSignature {
        signature: encode_multibase(&keys::sign(payload, seed)?),
        pq_signature: encode_long(&pq_sign(payload, seed)?),
    })
}

/// True only if both signatures are good.
pub fn verify_root(
    payload: &[u8],
    signature: &RootSignature,
    root: &[u8; 32],
    pq_root: &[u8],
) -> bool {
    let (Ok(first), Ok(second)) = (
        decode_multibase(&signature.signature),
        decode_long(&signature.pq_signature, PQ_SIGNATURE_LEN),
    ) else {
        return false;
    };
    keys::verify(payload, &first, root) && pq_verify(payload, &second, pq_root)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sha(bytes: &[u8]) -> String {
        use sha2::Digest;
        hex::encode(Sha256::digest(bytes))
    }

    /// Also checked with another library: packages/ts/idp-crypto/test/pq.test.ts
    /// Never update these values. If they change, every account is lost.
    #[test]
    fn the_calculated_key_never_changes() {
        let seed = [7u8; 32];
        assert_eq!(
            hex::encode(*derive_pq_seed(&seed)),
            "d543c01787f2d44bbe8af58a9bd0222acb9eead81b7673b4de465ff80443701c"
        );
        assert_eq!(
            sha(&pq_public_key(&seed)),
            "4cd2b1e6023ea267d2c6cdf9333c935ca4d0c8ff636d8e8450c97eda1237757d"
        );
        assert_eq!(
            sha(&pq_sign(b"hello", &seed).unwrap()),
            "ee52f7f74f2866a9792a25964e0da261f308e515d31f1a4863574426dcef119c"
        );
    }

    #[test]
    fn needs_both_signatures() {
        let (root, seed) = keys::generate_root_keypair();
        let (_, other) = keys::generate_root_keypair();
        let pq_root = pq_public_key(&seed);
        let good = sign_root(b"hello", &seed).unwrap();
        let bad = sign_root(b"hello", &other).unwrap();
        assert!(verify_root(b"hello", &good, &root, &pq_root));
        assert!(!verify_root(b"hallo", &good, &root, &pq_root));
        for (signature, pq_signature) in [
            (&good.signature, &bad.pq_signature),
            (&bad.signature, &good.pq_signature),
            (&good.signature, &String::new()),
            (&good.pq_signature, &good.signature),
        ] {
            let mixed = RootSignature {
                signature: signature.clone(),
                pq_signature: pq_signature.clone(),
            };
            assert!(!verify_root(b"hello", &mixed, &root, &pq_root));
        }
    }

    #[test]
    fn public_keys_survive_encoding() {
        let key = pq_public_key(&[1; 32]);
        assert_eq!(key.len(), PQ_PUBLIC_KEY_LEN);
        assert_eq!(
            decode_pq_public_key(&encode_pq_public_key(&key)).unwrap(),
            key
        );
        assert!(decode_pq_public_key("uAAAA").is_err());
        assert!(decode_pq_public_key(&encode_long(&[0; PQ_PUBLIC_KEY_LEN + 2])).is_err());
    }
}
