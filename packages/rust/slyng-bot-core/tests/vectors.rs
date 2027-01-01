//! The published test vectors of the key tree specifications, checked with the parts of this crate:
//! canonical JSON, IDs of statements, signatures, times and abilities. The steps are those of
//! https://docs.slyng.gg/specs/key-status#checking-a-signature. Bots don't need to check whole
//! trees, so the steps themselves aren't in the crate.

use serde_json::{json, Value};
use slyng_bot_core::{
    abilities::covers,
    encoding::{encode_key, id_of, is_signed_by},
    time::parse,
};
use syr_crypto_core::{genesis_root_multibase, verify_rotation_chain, RotationStatement};

const SKEW: f64 = 300_000.;

fn time(value: &Value) -> f64 {
    value.as_str().and_then(parse).unwrap_or(f64::NAN)
}
fn end(grant: &Value) -> f64 {
    match &grant["expires_at"] {
        Value::Null => f64::INFINITY,
        when => time(when),
    }
}
fn list(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}
fn all_covered(wide: &Value, narrow: &[Value]) -> bool {
    let covered = |n: &Value| {
        let n = n.as_str().unwrap();
        list(wide).iter().any(|w| covers(w.as_str().unwrap(), n))
    };
    narrow.iter().all(covered)
}
fn within(narrow: &Value, wide: &Value) -> bool {
    list(narrow).iter().all(|one| list(wide).contains(one))
}
fn has(all: &Value, one: &Value) -> bool {
    list(all).contains(one)
}

/// Only what the vectors with a wrong form need: everything is there, and nothing else.
fn well_formed(statement: &Value, kind: &str, names: &[&str], optional: &[&str]) -> bool {
    let members = statement.as_object().unwrap();
    statement["type"] == kind
        && names.iter().all(|name| members.contains_key(*name))
        && members
            .keys()
            .all(|name| names.contains(&name.as_str()) || optional.contains(&name.as_str()))
}
const GRANT: &[&str] = &[
    "type",
    "did",
    "issuer",
    "parent",
    "key",
    "holder",
    "host",
    "sites",
    "abilities",
    "depth",
    "issued_at",
    "expires_at",
    "nonce",
    "signature",
];
const ACTION: &[&str] = &[
    "type",
    "did",
    "key",
    "grant",
    "site",
    "action",
    "target",
    "body_hash",
    "issued_at",
    "nonce",
    "signature",
];

fn exceeds(child: &Value, parent: &Value) -> Option<&'static str> {
    let depth = |grant: &Value| grant["depth"].as_i64().unwrap();
    let everywhere = has(&parent["sites"], &"*".into());
    let host = match parent["holder"]["kind"] == "site" {
        true => &parent["holder"]["id"],
        false => &parent["host"],
    };
    let (from, parent_from) = (time(&child["issued_at"]), time(&parent["issued_at"]));
    Some(if depth(parent) < 1 || depth(child) > depth(parent) - 1 {
        "too_deep"
    } else if !all_covered(&parent["abilities"], list(&child["abilities"])) {
        "too_many_abilities"
    } else if !everywhere && !within(&child["sites"], &parent["sites"]) {
        "too_many_sites"
    } else if parent["servers"].is_array()
        && !(child["servers"].is_array() && within(&child["servers"], &parent["servers"]))
    {
        "too_many_servers"
    } else if from < parent_from || from >= end(parent) {
        "issued_outside_parent"
    } else if end(child) > end(parent) {
        "outlives_parent"
    } else if child["host"] != *host {
        "wrong_host"
    } else {
        return None;
    })
}

fn verify(evidence: &Value) -> Value {
    let invalid = |reason: &str| json!({ "result": "invalid", "reason": reason });
    let signed = |statement: &Value, key: &Value| is_signed_by(statement, key.as_str().unwrap());
    let (action, receipt) = (&evidence["action"], &evidence["receipt"]);
    let grants = list(&evidence["grants"]);
    if !well_formed(action, "syr.action/0.1", ACTION, &[])
        || !grants
            .iter()
            .all(|g| well_formed(g, "syr.grant/0.1", GRANT, &["servers"]))
    {
        return invalid("bad_format");
    }
    let (leaf, top) = (&grants[0], &grants[grants.len() - 1]);
    if action["did"] != leaf["did"]
        || action["key"] != leaf["key"]
        || action["grant"] != id_of(leaf)
    {
        return invalid("bad_chain");
    }
    if !signed(action, &action["key"]) {
        return invalid("bad_signature");
    }

    let now = time(&evidence["now"]);
    let mut at = now;
    if receipt.is_object() {
        let keys = &evidence["site_keys"][receipt["site"].as_str().unwrap()];
        if receipt["site"] != action["site"]
            || receipt["action"] != id_of(action)
            || !has(keys, &receipt["site_key"])
            || !signed(receipt, &receipt["site_key"])
        {
            return invalid("bad_receipt");
        }
        at = time(&receipt["received_at"]);
    }
    if (at - time(&action["issued_at"])).abs() > SKEW {
        let late = receipt.is_object();
        return invalid(if late { "wrong_time" } else { "no_receipt" });
    }

    for (i, grant) in grants.iter().enumerate() {
        if let Some(parent) = grants.get(i + 1) {
            if grant["parent"] != id_of(parent) || grant["issuer"] != parent["key"] {
                return invalid("bad_chain");
            }
            if let Some(problem) = exceeds(grant, parent) {
                return invalid(problem);
            }
        }
        if !signed(grant, &grant["issuer"]) {
            return invalid("bad_signature");
        }
    }

    let did = top["did"].as_str().unwrap();
    let rotations: Vec<RotationStatement> =
        serde_json::from_value(evidence["rotations"].clone()).unwrap();
    if verify_rotation_chain(did, &rotations).is_err() {
        return invalid("bad_rotation");
    }
    let mut roots = vec![genesis_root_multibase(did).unwrap()];
    roots.extend(rotations.iter().map(|r| r.new_root.clone()));
    let replaced = |root: usize| rotations.get(root).map(|r| parse(&r.rotated_at).unwrap());
    let root_of = |key: &Value| roots.iter().position(|root| key == root);
    let turn = root_of(&top["issuer"]);
    let site = &action["site"];
    let by_site = top["holder"]["kind"] == "bot"
        && top["holder"]["id"] == top["did"]
        && top["host"] == *site
        && list(&top["sites"]).iter().all(|s| s == site)
        && has(
            &evidence["site_keys"][site.as_str().unwrap()],
            &top["issuer"],
        );
    if turn.is_none() && !by_site {
        return invalid("not_the_root");
    }
    if turn.and_then(replaced).is_some_and(|until| at >= until) {
        return invalid("root_replaced");
    }

    if !all_covered(&leaf["abilities"], &[action["action"].clone()]) {
        return invalid("ability_missing");
    }
    if !has(&leaf["sites"], &"*".into()) && !has(&leaf["sites"], site) {
        return invalid("wrong_site");
    }
    if leaf["servers"].is_array() && !has(&leaf["servers"], &action["target"]["server"]) {
        return invalid("wrong_server");
    }

    for (i, grant) in grants.iter().enumerate() {
        let id = id_of(grant);
        for ended in list(&evidence["revocations"])
            .iter()
            .filter(|r| r["grant"] == id)
        {
            let by = &ended["issuer"];
            let own = *by == grant["key"];
            let above =
                grants[i..].iter().any(|g| g["issuer"] == *by) || by == roots.last().unwrap();
            let when = time(&ended["revoked_at"]);
            let stolen = ended["mode"] == "compromised";
            if (!own && !above)
                || root_of(by)
                    .and_then(replaced)
                    .is_some_and(|until| when >= until)
                || (own && stolen)
                || !signed(ended, by)
            {
                continue;
            }
            let from = if stolen { time(&ended["since"]) } else { when };
            let before = at < from && at < when;
            if !receipt.is_object() || !before {
                return json!({ "result": "revoked", "grant": id });
            }
        }
    }

    if grants.iter().any(|g| at < time(&g["issued_at"]) - SKEW) {
        return invalid("not_started");
    }
    if grants.iter().any(|g| at >= end(g)) {
        return invalid("expired");
    }
    let silent = grants
        .iter()
        .position(|g| has(&evidence["unreachable"], &g["host"]));
    if let Some(silent) = silent {
        let host = silent.checked_sub(1).map(|i| &grants[i]["host"]);
        return json!({ "result": "verified_up_to", "host": host });
    }
    if turn.is_none() {
        return json!({ "result": "verified_up_to", "host": top["host"] });
    }
    let over = grants.iter().any(|g| now >= end(g));
    json!({ "result": if over { "expired" } else { "verified" } })
}

#[test]
fn published_vectors() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../apps/slyng/docs/static/vectors/key-trees.json"
    );
    let published: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    for key in list(&published["keys"]) {
        let hex = key["seed"].as_str().unwrap();
        let seed: Vec<u8> = (0..64)
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
            .collect();
        let pair = ed25519_dalek::SigningKey::from_bytes(&seed.try_into().unwrap());
        assert_eq!(key["public_key"], encode_key(&pair.verifying_key()));
    }
    let cases = list(&published["cases"]);
    assert!(cases.len() >= 31);
    for case in cases {
        assert_eq!(
            verify(&case["evidence"]),
            case["expected"],
            "{}",
            case["name"]
        );
    }
}
