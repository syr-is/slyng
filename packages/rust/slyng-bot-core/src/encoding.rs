//! Canonical JSON, multibase and base64url, exactly as `packages/ts/key-trees` writes them.

use base64::{
    alphabet::URL_SAFE,
    engine::{general_purpose::NO_PAD, GeneralPurpose, GeneralPurposeConfig},
    Engine,
};
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use serde_json::Value;
use sha2::{Digest, Sha256};

/// Says that an Ed25519 public key follows.
const ED25519: [u8; 2] = [0xed, 0x01];

const URL: GeneralPurpose = GeneralPurpose::new(&URL_SAFE, NO_PAD);
/// `atob` overlooks bits that are left over, and so has to everyone who reads the same keys.
const LENIENT: GeneralPurpose = GeneralPurpose::new(
    &URL_SAFE,
    GeneralPurposeConfig::new()
        .with_encode_padding(false)
        .with_decode_padding_mode(base64::engine::DecodePaddingMode::RequireNone)
        .with_decode_allow_trailing_bits(true),
);

/// RFC 8785: the same value is always the same text, whoever writes it. Not `serde_jcs`, which
/// sorts names by their escaped UTF-8 instead of by UTF-16 units.
pub fn canonicalize(value: &Value) -> String {
    let mut out = String::new();
    write(value, &mut out);
    out
}

fn write(value: &Value, out: &mut String) {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        // All numbers are doubles there, so the big ones lose the same digits here.
        Value::Number(n) => {
            out.push_str(ryu_js::Buffer::new().format(n.as_f64().unwrap_or_default()))
        }
        Value::String(s) => text(s, out),
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write(item, out);
            }
            out.push(']');
        }
        Value::Object(members) => {
            let mut members: Vec<_> = members.iter().collect();
            members.sort_by(|(a, _), (b, _)| a.encode_utf16().cmp(b.encode_utf16()));
            out.push('{');
            for (i, (name, member)) in members.into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                text(name, out);
                out.push(':');
                write(member, out);
            }
            out.push('}');
        }
    }
}

fn text(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c < ' ' => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

pub fn to_base64url(bytes: &[u8]) -> String {
    URL.encode(bytes)
}
pub fn from_base64url(text: &str) -> Option<Vec<u8>> {
    URL.decode(text).ok()
}

/// `sha256-` and the hash of a text.
pub fn hash_of(text: &str) -> String {
    format!("sha256-{}", to_base64url(&Sha256::digest(text)))
}

/// Base58 with a `z` in front, as keys and signatures are written.
fn encode_multibase(bytes: &[u8]) -> String {
    format!("z{}", bs58::encode(bytes).into_string())
}
/// None unless it is the one proper spelling of `N` bytes.
pub fn multibase<const N: usize>(text: &str) -> Option<[u8; N]> {
    // Longer ones would only take time.
    if text.len() > N * 2 {
        return None;
    }
    let digits = bs58::decode(text.strip_prefix('z')?);
    digits.into_vec().ok()?.try_into().ok()
}

pub fn encode_key(key: &VerifyingKey) -> String {
    encode_multibase(&[&ED25519[..], key.as_bytes()].concat())
}
pub fn decode_key(text: &str) -> Option<VerifyingKey> {
    let bytes = multibase::<34>(text)?;
    let raw = bytes.strip_prefix(&ED25519[..])?;
    VerifyingKey::from_bytes(raw.try_into().ok()?).ok()
}

pub fn without_signature(statement: &Value) -> Value {
    let mut rest = statement.clone();
    if let Some(members) = rest.as_object_mut() {
        members.remove("signature");
    }
    rest
}
/// Names a statement by what it says. The signature isn't part of it.
pub fn id_of(statement: &Value) -> String {
    hash_of(&canonicalize(&without_signature(statement)))
}
pub fn sign_statement(mut statement: Value, key: &SigningKey) -> Value {
    let signature = key.sign(canonicalize(&statement).as_bytes());
    statement["signature"] = encode_multibase(&signature.to_bytes()).into();
    statement
}
/// Anything odd counts as not signed.
pub fn is_signed_by(statement: &Value, key: &str) -> bool {
    let signature = statement["signature"].as_str().and_then(multibase::<64>);
    let (Some(signature), Some(key)) = (signature, decode_key(key)) else {
        return false;
    };
    let text = canonicalize(&without_signature(statement));
    is_good(text.as_bytes(), &signature, &key)
}
/// Strict, so that nobody can make a key that fits every signature.
pub fn is_good(text: &[u8], signature: &[u8; 64], key: &VerifyingKey) -> bool {
    key.verify_strict(text, &Signature::from_bytes(signature))
        .is_ok()
}

const SEED_PREFIX: &str = "slyng_key_";
/// A private key as one word, to keep next to a bot's token.
pub fn seed_to_text(seed: &[u8; 32]) -> String {
    format!("{SEED_PREFIX}{}", to_base64url(seed))
}
pub fn key_from_text(text: &str) -> Option<SigningKey> {
    let rest = text.trim().strip_prefix(SEED_PREFIX)?;
    let seed: [u8; 32] = LENIENT.decode(rest).ok()?.try_into().ok()?;
    Some(SigningKey::from_bytes(&seed))
}
