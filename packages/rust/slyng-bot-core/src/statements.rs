//! What websites check: who opened a dashboard, and who signed in. Each takes two steps, as the
//! keys of the site are fetched in between, which is the host's work.

use crate::{
    encoding::{decode_key, from_base64url, is_good, is_signed_by},
    limits::{ASK_AGAIN_MS, KEEP_KEYS_MS},
    time,
};
use ed25519_dalek::VerifyingKey;
use serde_json::{Map, Value};

/// A code to tell them apart by, and words for people.
pub type Problem = (&'static str, &'static str);

fn check(ok: bool, code: &'static str, message: &'static str) -> Result<(), Problem> {
    if ok {
        Ok(())
    } else {
        Err((code, message))
    }
}

/// Whether to get the keys of a site again. `age` is missing if they never were. Asked early for a
/// key that is new, but not each time someone makes one up.
pub fn keys_are_stale(age: Option<f64>, has_key: bool) -> bool {
    age.is_none_or(|age| age > KEEP_KEYS_MS || (!has_key && age > ASK_AGAIN_MS))
}

const UNKNOWN_KEY: Problem = ("unknown_key", "The key isn't one of the site's");
const BAD_SIGNATURE: Problem = ("bad_signature", "The signature is wrong");

// ── Dashboards ─────────────────────────────────────────────────────────────

const LAUNCH: &str = "slyng.dashboard-launch/0.1";
const REQUIRED: &[&str] = &[
    "type",
    "site",
    "site_key",
    "audience",
    "bot",
    "private_id",
    "surface",
    "nonce",
    "issued_at",
    "expires_at",
    "signature",
];
const OPTIONAL: &[&str] = &["server_id", "channel_id"];
const LAUNCH_LONGEST_MS: f64 = 300_000.;
/// How far the clocks of the two servers may be apart.
const CLOCK_MS: f64 = 30_000.;

/// `site` and `audience` are origins.
pub struct ExpectedLaunch {
    pub site: String,
    pub audience: String,
    pub bot: String,
    pub nonce: String,
}

fn launch(text: &str) -> Result<Value, Problem> {
    let read = || {
        let statement: Value = serde_json::from_str(text).ok()?;
        let fields = statement.as_object()?;
        let right = statement["type"] == LAUNCH
            && REQUIRED.iter().all(|name| statement[*name].is_string())
            && fields.iter().all(|(name, value)| match name.as_str() {
                "profile" => value["did"].is_string(),
                "friends" => value
                    .as_array()
                    .is_some_and(|friends| friends.iter().all(Value::is_string)),
                name if OPTIONAL.contains(&name) => value.is_string(),
                name => REQUIRED.contains(&name),
            });
        right.then_some(statement)
    };
    read().ok_or(("invalid", "That isn't a dashboard statement"))
}

/// Everything but the signature. Gives the key that has to be one of the site's.
pub fn read_launch(text: &str, expected: &ExpectedLaunch, now: f64) -> Result<String, Problem> {
    let statement = launch(text)?;
    let said = |name: &str| statement[name].as_str().unwrap_or_default();
    let (site, audience) = (&expected.site, &expected.audience);
    check(
        said("site") == site,
        "wrong_site",
        "The statement is from another site",
    )?;
    check(
        said("audience") == audience,
        "wrong_audience",
        "The statement is for another dashboard",
    )?;
    check(
        said("bot") == expected.bot,
        "wrong_bot",
        "The statement is for another bot",
    )?;
    check(
        said("nonce") == expected.nonce,
        "wrong_nonce",
        "The nonce is not the one you made",
    )?;
    let in_time = match (
        time::parse(said("issued_at")),
        time::parse(said("expires_at")),
    ) {
        (Some(from), Some(until)) => {
            until > from
                && until - from <= LAUNCH_LONGEST_MS
                && now >= from - CLOCK_MS
                && now < until
        }
        _ => false,
    };
    check(
        in_time,
        "expired",
        "The statement is too old, or not valid yet",
    )?;
    Ok(said("site_key").into())
}

/// The second step. `known` says whether the key is one of the site's.
pub fn verify_launch(text: &str, known: bool) -> Result<(), Problem> {
    let statement = launch(text)?;
    let key = statement["site_key"].as_str().unwrap_or_default();
    check(known, UNKNOWN_KEY.0, UNKNOWN_KEY.1)?;
    let fits = decode_key(key).is_some();
    check(fits, "unknown_key", "The site's key isn't an Ed25519 key")?;
    check(
        is_signed_by(&statement, key),
        BAD_SIGNATURE.0,
        BAD_SIGNATURE.1,
    )
}

/// The keys a site signs with, from its `did.json`.
pub fn launch_keys(document: &str) -> Vec<String> {
    let document: Value = serde_json::from_str(document).unwrap_or_default();
    let list = |name: &str| document[name].as_array().cloned().unwrap_or_default();
    let signs = list("authentication");
    list("verificationMethod")
        .iter()
        .filter(|method| signs.contains(&method["id"]))
        .filter_map(|method| method["publicKeyMultibase"].as_str().map(Into::into))
        .collect()
}

// ── Signing in ─────────────────────────────────────────────────────────────

const LOGOUT: &str = "http://schemas.openid.net/event/backchannel-logout";
const OLDEST_S: f64 = 300.;
const CLOCK_S: f64 = 30.;

#[derive(Clone, Copy, PartialEq)]
pub enum TokenKind {
    Id,
    Logout,
}
pub struct ExpectedToken {
    /// An origin.
    pub site: String,
    pub client_id: String,
    /// Only for an ID token.
    pub nonce: String,
}

fn part(text: &str) -> Option<(String, Map<String, Value>)> {
    let text = String::from_utf8(from_base64url(text)?).ok()?;
    match serde_json::from_str(&text).ok()? {
        Value::Object(fields) => Some((text, fields)),
        _ => None,
    }
}

/// Everything that can be said without the key. Gives the ID of that key.
pub fn read_token(
    token: &str,
    kind: TokenKind,
    expected: &ExpectedToken,
    now_ms: f64,
) -> Result<String, Problem> {
    let not_a_token = ("invalid", "Not a token");
    let parts: Vec<&str> = token.split('.').collect();
    let [header, claims, signature] = parts[..] else {
        return Err(not_a_token);
    };
    check(
        token.len() < 20_000 && !signature.is_empty(),
        not_a_token.0,
        not_a_token.1,
    )?;
    let (_, header) = part(header).ok_or(not_a_token)?;
    let (_, claims) = part(claims).ok_or(not_a_token)?;
    let typ = match kind {
        TokenKind::Id => "JWT",
        TokenKind::Logout => "logout+jwt",
    };
    let text = |fields: &Map<String, Value>, name: &str| -> Option<String> {
        fields.get(name)?.as_str().map(Into::into)
    };
    let kid = text(&header, "kid").filter(|_| {
        text(&header, "alg").as_deref() == Some("EdDSA")
            && text(&header, "typ").as_deref() == Some(typ)
    });
    let kid = kid.ok_or((
        "invalid",
        "The token is of another kind, or signed in another way",
    ))?;
    let from = text(&claims, "iss");
    check(
        from.as_ref() == Some(&expected.site),
        "wrong_site",
        "The token is from another site",
    )?;
    let somebody = text(&claims, "sub").is_some_and(|sub| !sub.is_empty());
    check(somebody, "invalid", "The token names nobody")?;
    let number = |name: &str| claims.get(name).and_then(Value::as_f64);
    let now = now_ms / 1000.;
    let in_time = match (number("iat"), number("exp")) {
        (Some(iat), Some(exp)) => {
            now < exp && now >= iat - CLOCK_S && now <= iat + OLDEST_S + CLOCK_S
        }
        _ => false,
    };
    check(in_time, "expired", "The token is too old, or not valid yet")?;
    Ok(kid)
}

/// The second step, with the key of that ID as it is in the site's list (`x`), if it is there.
/// Gives the claims as JSON.
pub fn verify_token(
    token: &str,
    kind: TokenKind,
    expected: &ExpectedToken,
    x: Option<&str>,
) -> Result<String, Problem> {
    let raw: Option<[u8; 32]> = x.and_then(from_base64url).and_then(|x| x.try_into().ok());
    let key = raw.and_then(|raw| VerifyingKey::from_bytes(&raw).ok());
    let key = key.ok_or(UNKNOWN_KEY)?;
    let (signed, signature) = token.rsplit_once('.').ok_or(BAD_SIGNATURE)?;
    let signature = from_base64url(signature).and_then(|bytes| bytes.try_into().ok());
    let good = signature.is_some_and(|signature| is_good(signed.as_bytes(), &signature, &key));
    check(good, BAD_SIGNATURE.0, BAD_SIGNATURE.1)?;

    let claims = signed.split_once('.').and_then(|(_, claims)| part(claims));
    let (text, claims) = claims.ok_or(("invalid", "Not a token"))?;
    let of = |name: &str| claims.get(name).unwrap_or(&Value::Null);
    let wrong_client = ("wrong_client", "The token is for another website");
    let client = Value::from(expected.client_id.as_str());
    match kind {
        TokenKind::Id => {
            check(*of("aud") == client, wrong_client.0, wrong_client.1)?;
            let same = !expected.nonce.is_empty() && *of("nonce") == expected.nonce.as_str();
            check(same, "wrong_nonce", "The nonce is not the one you made")?;
            check(
                !claims.contains_key("events"),
                "invalid",
                "That isn't an ID token",
            )?;
        }
        TokenKind::Logout => {
            let for_us = match of("aud") {
                Value::Array(all) => all.contains(&client),
                one => *one == client,
            };
            check(for_us, wrong_client.0, wrong_client.1)?;
            let event = &of("events")[LOGOUT];
            let is_logout = (event.is_object() || event.is_array())
                && of("jti").is_string()
                && !claims.contains_key("nonce");
            check(is_logout, "invalid", "That isn't a logout token")?;
        }
    }
    Ok(text)
}

/// The Ed25519 keys in a site's JWKS: their IDs and `x`.
pub fn token_keys(jwks: &str) -> Vec<(String, String)> {
    let jwks: Value = serde_json::from_str(jwks).unwrap_or_default();
    let keys = jwks["keys"].as_array().cloned().unwrap_or_default();
    keys.iter()
        .filter(|key| key["kty"] == "OKP" && key["crv"] == "Ed25519")
        .filter_map(|key| Some((key["kid"].as_str()?.into(), key["x"].as_str()?.into())))
        .collect()
}
