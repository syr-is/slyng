//! The cases in `conformance/`, against the crate itself. `@slyng/bot` and the library for Python
//! run the same ones against the WebAssembly.

use serde_json::{json, Value};
use slyng_bot_core::{
    address, builders, encoding, errors::*, grants, limits::PERMISSIONS, ops, retry, session::*,
    signing::*, statements as st,
};

fn load(name: &str) -> Vec<Value> {
    let path = format!("{}/conformance/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn text(value: &Value, name: &str) -> String {
    value[name].as_str().unwrap_or_default().into()
}
fn maybe(value: &Value, name: &str) -> Option<String> {
    value[name].as_str().map(Into::into)
}
fn bytes(value: &Value) -> Vec<u8> {
    let hex = value["hex"].as_str().unwrap();
    let pairs = (0..hex.len()).step_by(2);
    pairs
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
        .collect()
}
fn refusal(value: &Value) -> Refusal {
    Refusal {
        status: value["status"].as_u64().unwrap() as u32,
        details: text(value, "details"),
        retry_after_ms: maybe(value, "retryAfterMs"),
        slyng_error: maybe(value, "slyngError"),
        slyng_error_reason: maybe(value, "slyngErrorReason"),
        missing_permission: maybe(value, "missingPermission"),
        error_code: maybe(value, "errorCode"),
    }
}
fn identity(value: &Value) -> Identity {
    Identity {
        did: text(value, "did"),
        grant: text(value, "grant"),
        site: text(value, "site"),
        key: text(value, "key"),
    }
}
fn failure(f: Failure) -> Value {
    json!({
        "code": f.code, "message": f.message, "grantCode": f.grant_code, "reason": f.reason,
        "missing": f.missing,
    })
}
fn or_throws<T: Into<Value>>(result: Result<T, Failure>) -> Value {
    result.map_or_else(|f| json!({ "throws": failure(f) }), Into::into)
}
fn or_problem<T: Into<Value>>(result: Result<T, st::Problem>) -> Value {
    result.map_or_else(
        |(code, message)| json!({ "throws": { "code": code, "message": message } }),
        Into::into,
    )
}

/// What isn't there is null in the cases, and left out by others. Numbers are all the same.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            let names = x.keys().chain(y.keys());
            names.into_iter().all(|name| same(&a[name], &b[name]))
        }
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(x, y)| same(x, y))
        }
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        _ => a == b,
    }
}

fn run(call: &str, a: &Value) -> Value {
    let s = |i: usize| a[i].as_str().unwrap_or_default();
    let n = |i: usize| a[i].as_f64().unwrap();
    let yes = |i: usize| a[i].as_bool().unwrap();
    let kind = |i: usize| match s(i) {
        "logout" => st::TokenKind::Logout,
        _ => st::TokenKind::Id,
    };
    let expected = |i: usize| st::ExpectedToken {
        site: text(&a[i], "site"),
        client_id: text(&a[i], "clientId"),
        nonce: text(&a[i], "nonce"),
    };
    match call {
        "calls.describe" => failure(refusal(&a[0]).failure(s(1))),
        "calls.afterFailure" => {
            match retry::after_failure(s(0), &refusal(&a[1]), s(2), n(3) as u32, yes(4)) {
                retry::Next::Wait(ms) => json!({ "tag": "wait", "val": ms }),
                retry::Next::Unsigned => json!({ "tag": "unsigned" }),
                retry::Next::GiveUp(f) => json!({ "tag": "give-up", "val": failure(f) }),
            }
        }
        "calls.checkAddress" => or_throws(
            address::check_address(s(0), s(1), s(2), yes(3))
                .map(|(address, secure)| json!({ "address": address, "secure": secure })),
        ),
        "calls.checkToken" => or_throws(address::check_token(s(0))),
        "calls.checkBuilt" => builders::check(s(0), s(1)).into(),
        "signing.newKey" => encoding::seed_to_text(&bytes(&a[0]).try_into().unwrap()).into(),
        "signing.publicKey" => or_throws(public_key(s(0))),
        "signing.signedAsBot" => ops::Spec::of(s(0))
            .is_some_and(ops::Spec::signed_as_bot)
            .into(),
        "signing.signCall" => {
            let place = Place {
                server_id: maybe(&a[3], "serverId"),
                action: maybe(&a[3], "action"),
                edits: maybe(&a[3], "edits"),
            };
            let entropy = bytes(&a[5]).try_into().unwrap();
            let who = identity(&a[2]);
            or_throws(sign_call(s(0), &bytes(&a[1]), &who, &place, n(4), &entropy))
        }
        "signing.keyProof" => or_throws(grants::key_proof(s(0), s(1), s(2), s(3))),
        "signing.checkOwnKey" => or_throws(grants::check_own_key(s(0), a[1].as_str(), yes(2))),
        "signing.ask" => or_throws(
            grants::ask(
                &identity(&a[0]),
                s(1),
                n(2),
                &bytes(&a[3]).try_into().unwrap(),
            )
            .map(|q| json!({ "request": q.request, "key": q.key, "expiresAt": q.expires_at })),
        ),
        "signing.readAnswer" => or_throws(
            grants::read_answer(s(0), a[1].as_str(), a[2].as_str(), s(3)).map(
                |answer| match answer {
                    grants::Answer::Person(text) => json!({ "tag": "person", "val": text }),
                    grants::Answer::Grant(g) => json!({ "tag": "grant", "val": {
                        "id": g.id, "did": g.did, "site": g.site, "key": g.key,
                        "abilities": g.abilities, "servers": g.servers, "expiresAt": g.expires_at,
                    }}),
                },
            ),
        ),
        "statements.keysAreStale" => st::keys_are_stale(a[0].as_f64(), yes(1)).into(),
        "statements.readLaunch" => {
            let expected = st::ExpectedLaunch {
                site: text(&a[1], "site"),
                audience: text(&a[1], "audience"),
                bot: text(&a[1], "bot"),
                nonce: text(&a[1], "nonce"),
            };
            or_problem(st::read_launch(s(0), &expected, n(2)))
        }
        "statements.verifyLaunch" => or_problem(st::verify_launch(s(0), yes(1))),
        "statements.launchKeys" => st::launch_keys(s(0)).into(),
        "statements.readToken" => or_problem(st::read_token(s(0), kind(1), &expected(2), n(3))),
        "statements.verifyToken" => {
            or_problem(st::verify_token(s(0), kind(1), &expected(2), a[3].as_str()))
        }
        "statements.tokenKeys" => st::token_keys(s(0))
            .into_iter()
            .map(|(kid, x)| json!({ "kid": kid, "x": x }))
            .collect(),
        _ => panic!("no such call: {call}"),
    }
}

#[test]
fn rules_signing_and_statements() {
    for name in ["rules", "signing", "statements"] {
        let cases = load(name);
        assert!(!cases.is_empty());
        for case in cases {
            let found = run(case["call"].as_str().unwrap(), &case["args"]);
            let (name, wanted) = (&case["name"], &case["gives"]);
            assert!(
                same(&found, wanted),
                "{name}\n found {found}\nwanted {wanted}"
            );
        }
    }
}

#[test]
fn sessions() {
    for case in load("sessions") {
        let timing = &case["timing"];
        let mut session = Session::new(Timing {
            silence: timing["silence"].as_f64().unwrap(),
            backoff: timing["backoff"].as_f64().unwrap(),
            max_backoff: timing["maxBackoff"].as_f64().unwrap(),
        });
        for step in case["steps"].as_array().unwrap() {
            let a = &step["args"];
            let n = |i: usize| a[i].as_f64().unwrap();
            let found = match step["call"].as_str().unwrap() {
                "hello" => session
                    .hello(n(0))
                    .map(|(id, last)| json!({ "sessionId": id, "lastSequence": last }))
                    .into(),
                "beat" => session.beat(n(0)).into(),
                "ready" => session
                    .ready(a[0].as_str().unwrap().into(), n(1), n(2))
                    .into(),
                "resumed" => {
                    session.resumed(n(0));
                    Value::Null
                }
                "received" => session.received(n(0), n(1)).into(),
                _ => {
                    let val = &a[0]["val"];
                    let ending = match a[0]["tag"].as_str().unwrap() {
                        "closed" => Ending::Closed,
                        "silent" => Ending::Silent,
                        "told" => Ending::Told {
                            reason: text(val, "reason"),
                            reconnect: val["reconnect"] == true,
                        },
                        _ => Ending::Refused {
                            refusal: refusal(&val["refusal"]),
                            token: text(val, "token"),
                        },
                    };
                    match session.ended(ending, n(1)) {
                        Then::Again { attempt, delay } => {
                            json!({ "tag": "again", "val": { "attempt": attempt, "delay": delay } })
                        }
                        Then::GiveUp(f) => json!({ "tag": "give-up", "val": failure(f) }),
                    }
                }
            };
            assert!(
                same(&found, &step["gives"]),
                "{}: {step}\n found {found}",
                case["name"]
            );
        }
    }
}

#[test]
fn canonical_json() {
    for case in load("canonical") {
        let value = serde_json::from_str(case["json"].as_str().unwrap()).unwrap();
        assert_eq!(encoding::canonicalize(&value), case["text"]);
    }
}

/// The sets themselves are a few lines in each language. Here it's about the bits.
#[test]
fn permissions() {
    let bit = |name: &Value| 1u64 << PERMISSIONS.iter().find(|(n, _)| name == n).unwrap().1;
    for case in load("permissions") {
        if case["call"] == "bits" {
            let names = case["args"][0].as_array().unwrap();
            let bits = names.iter().fold(0, |all, name| all | bit(name));
            assert_eq!(case["gives"], bits.to_string());
        }
    }
}

/// Everything that signs takes a seed, so nothing here needs randomness of its own.
#[test]
fn keys_are_those_of_syr() {
    let seed = [9; 32];
    let key = public_key(&encoding::seed_to_text(&seed)).unwrap();
    let public = syr_crypto_core::derive_public_key_from_seed(&seed);
    assert_eq!(
        format!("did:syr:{key}"),
        syr_crypto_core::derive_did(&public)
    );
    assert_eq!(syr_crypto_core::decode_public_key(&key).unwrap(), public);
}
