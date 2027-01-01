//! Signed actions: https://docs.slyng.gg/specs/signed-actions

use crate::{
    encoding::{canonicalize, encode_key, hash_of, key_from_text, sign_statement, to_base64url},
    errors::{Failure, BAD_KEY},
    ops::{request_fields, Spec, TARGETS},
    time::to_iso,
};
use ed25519_dalek::SigningKey;
use serde_json::{json, Map, Value};

/// Whose key signs, and what allows it.
pub struct Identity {
    pub did: String,
    pub grant: String,
    pub site: String,
    pub key: String,
}
/// What the request doesn't say by itself.
#[derive(Default)]
pub struct Place {
    pub server_id: Option<String>,
    /// For what two abilities can do. The first that fits otherwise.
    pub action: Option<String>,
    /// The action behind a message, before it is changed.
    pub edits: Option<String>,
}

pub fn key_of(text: &str) -> Result<SigningKey, Failure> {
    key_from_text(text).ok_or_else(|| Failure::new("bad_key", BAD_KEY))
}
pub fn public_key(text: &str) -> Result<String, Failure> {
    Ok(encode_key(&key_of(text)?.verifying_key()))
}

/// 18 random bytes for the salt, then 18 for the nonce.
pub type ActionEntropy = [u8; 36];

/// The signed action for a call, as the text that goes into `slyng-action-bin`. `request` is the
/// protobuf message as it will be sent.
pub fn sign_call(
    call: &str,
    request: &[u8],
    who: &Identity,
    place: &Place,
    now_ms: f64,
    entropy: &ActionEntropy,
) -> Result<String, Failure> {
    let key = key_of(&who.key)?;
    let invalid = || Failure::new("invalid", "This can't be signed");
    let spec = Spec::of(call).ok_or_else(invalid)?;
    let mut fields = request_fields(call, request).ok_or_else(invalid)?;
    if let (None, Some(thread)) = (fields.get("channel_id"), fields.get("thread_id").cloned()) {
        fields.insert("channel_id".into(), thread);
    }
    let sent = |name: &str| fields.get(name).and_then(Value::as_str);
    let server = place.server_id.as_deref().or(sent("server_id"));
    let server = server.filter(|id| !id.is_empty());

    let mut target = Map::new();
    if let Some(server) = server {
        target.insert("server".into(), server.into());
    }
    for name in spec.target {
        let (_, field) = TARGETS.iter().find(|(part, _)| part == name).unwrap();
        target.insert((*name).into(), sent(field).unwrap_or("undefined").into());
    }
    let action = place.action.as_deref();
    let body = match fields.get("body") {
        Some(Value::Object(body)) => spec.body(body, place.edits.as_deref()),
        _ => spec.body(&fields, place.edits.as_deref()),
    };

    let (salt, nonce) = entropy.split_at(18);
    let salt = to_base64url(salt);
    let statement = json!({
        "type": "syr.action/0.1",
        "did": who.did,
        "grant": who.grant,
        "site": who.site,
        "action": action.unwrap_or_else(|| spec.action(server.is_some())),
        "target": target,
        "key": encode_key(&key.verifying_key()),
        "body_hash": hash_body(body, &salt),
        "issued_at": to_iso(now_ms),
        "nonce": to_base64url(nonce),
    });
    let signed = sign_statement(statement, &key);
    Ok(canonicalize(&json!({ "action": signed, "salt": salt })))
}

/// The hash in an action. Without the salt, a short text could be guessed from it.
pub fn hash_body(mut body: Value, salt: &str) -> String {
    body["salt"] = salt.into();
    hash_of(&canonicalize(&body))
}
