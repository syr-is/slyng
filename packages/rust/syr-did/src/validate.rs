//! Validate did:syr identifiers.

use syr_crypto_core::identity::is_hash_did;

use crate::parse::parse_did;

/// Check if a string is a valid did:syr identifier, of either kind: one that
/// contains the first root key, or one with the hash of its record.
pub fn is_valid_syr_did(did: &str) -> bool {
    parse_did(did).is_ok() || is_hash_did(did)
}

#[cfg(test)]
mod tests {
    use super::*;
    use syr_crypto_core::encoding::derive_did;
    use syr_crypto_core::keys::generate_root_keypair;

    #[test]
    fn is_valid_syr_did_true_for_valid() {
        let (pub_k, _) = generate_root_keypair();
        let did = derive_did(&pub_k);
        assert!(is_valid_syr_did(&did));
    }

    #[test]
    fn is_valid_syr_did_true_for_a_hash() {
        assert!(is_valid_syr_did(
            "did:syr:zQmZsoab1bSUqPu6mQxCygjEuvKXsscXgR4PZM6XwuSbLjM"
        ));
    }

    #[test]
    fn is_valid_syr_did_false_for_invalid() {
        assert!(!is_valid_syr_did("did:web:example.com"));
        assert!(!is_valid_syr_did(""));
        assert!(!is_valid_syr_did("did:syr:abc123"));
    }
}
