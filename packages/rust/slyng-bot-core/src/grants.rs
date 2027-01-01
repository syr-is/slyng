//! Asking people for grants, and the bot's own key: https://docs.slyng.gg/specs/bot-grants

use crate::{
    encoding::{canonicalize, encode_key, id_of, seed_to_text, sign_statement, to_base64url},
    errors::{Failure, GRANT_ERRORS},
    limits::REQUEST_LASTS_MS,
    signing::{key_of, public_key, Identity},
    time::to_iso,
};
use ed25519_dalek::SigningKey;
use serde_json::{json, Value};

/// The text for `RegisterKey`, which shows that the bot has the private half.
pub fn key_proof(bot: &str, site: &str, challenge: &str, key: &str) -> Result<String, Failure> {
    let key = key_of(key)?;
    let proof = json!({
        "type": "syr.key-proof/0.1",
        "bot": bot,
        "site": site,
        "challenge": challenge,
        "key": encode_key(&key.verifying_key()),
    });
    Ok(canonicalize(&sign_statement(proof, &key)))
}

/// Whether the key that the site knows for a bot is this one.
pub fn check_own_key(key: &str, known: Option<&str>, has_grant: bool) -> Result<(), Failure> {
    if has_grant && known == Some(&public_key(key)?) {
        return Ok(());
    }
    Err(Failure::new(
        "bad_key",
        "The site knows another key for this bot. Its creator can replace it on the page for developers",
    ))
}

pub struct Question {
    /// For `RequestGrant`.
    pub request: String,
    /// The private key that the grant will be for.
    pub key: String,
    pub expires_at: f64,
}

/// A question to someone, signed by the bot. `options` is JSON with `person`, and maybe `identity`,
/// `abilities`, `servers`, `days`, `returnTo` and `state`. 32 random bytes become the new key, and
/// 18 the nonce.
pub fn ask(
    own: &Identity,
    options: &str,
    now_ms: f64,
    entropy: &[u8; 50],
) -> Result<Question, Failure> {
    let signer = key_of(&own.key)?;
    let invalid = || Failure::new("invalid", "These options for a request are not right");
    let options: Value = serde_json::from_str(options).map_err(|_| invalid())?;
    let (seed, nonce) = entropy.split_at(32);
    let seed: [u8; 32] = seed.try_into().unwrap();
    let wanted = options["abilities"].as_array().cloned().unwrap_or_default();
    let abilities: Vec<Value> = wanted
        .iter()
        .map(|a| json!({ "id": a["id"], "why": a["why"], "required": a["required"] == true }))
        .collect();
    let identity = options["identity"]
        .as_str()
        .unwrap_or(match abilities.len() {
            0 => "private",
            _ => "site",
        });
    let expires_at = now_ms + REQUEST_LASTS_MS;
    let mut statement = json!({
        "type": "syr.grant-request/0.1",
        "bot": own.did,
        "key": encode_key(&SigningKey::from_bytes(&seed).verifying_key()),
        "site": own.site,
        "person": options["person"].as_str().ok_or_else(invalid)?,
        "identity": identity,
        "abilities": abilities,
        "depth": 0,
        "suggested_days": options["days"],
        "issued_at": to_iso(now_ms),
        "expires_at": to_iso(expires_at),
        "nonce": to_base64url(nonce),
    });
    for (from, to) in [
        ("servers", "servers"),
        ("returnTo", "return_to"),
        ("state", "state"),
    ] {
        if !options[from].is_null() {
            statement[to] = options[from].clone();
        }
    }
    Ok(Question {
        request: canonicalize(&sign_statement(statement, &signer)),
        key: seed_to_text(&seed),
        expires_at,
    })
}

#[derive(Debug, PartialEq)]
pub struct Grant {
    pub id: String,
    pub did: String,
    pub site: String,
    pub key: String,
    pub abilities: Vec<String>,
    pub servers: Option<Vec<String>>,
    pub expires_at: Option<String>,
}
#[derive(Debug, PartialEq)]
pub enum Answer {
    Grant(Grant),
    /// The statement of the site about who someone is.
    Person(String),
}

/// What someone answered. `key` is the one that `ask` made.
pub fn read_answer(
    state: &str,
    grant: Option<&str>,
    statement: Option<&str>,
    key: &str,
) -> Result<Answer, Failure> {
    if state == "refused" {
        return Err(grant_failure("request_refused"));
    }
    let Some(grant) = grant.filter(|text| !text.is_empty()) else {
        return Ok(Answer::Person(statement.unwrap_or("{}").into()));
    };
    let strings = |value: &Value| -> Option<Vec<String>> {
        let items = value.as_array()?.iter();
        items.map(|item| item.as_str().map(Into::into)).collect()
    };
    let read = || {
        let grant: Value = serde_json::from_str(grant).ok()?;
        Some(Grant {
            id: id_of(&grant),
            did: grant["did"].as_str()?.into(),
            site: grant["host"].as_str()?.into(),
            key: key.into(),
            abilities: strings(&grant["abilities"])?,
            servers: strings(&grant["servers"]),
            expires_at: grant["expires_at"].as_str().map(Into::into),
        })
    };
    let odd = || Failure::new("server_error", "The site's answer can't be read");
    read().map(Answer::Grant).ok_or_else(odd)
}

pub fn grant_failure(code: &str) -> Failure {
    let known = GRANT_ERRORS.iter().find(|(id, _)| *id == code);
    Failure {
        grant_code: Some(code.into()),
        ..Failure::new("forbidden", known.map_or("", |(_, message)| message))
    }
}
