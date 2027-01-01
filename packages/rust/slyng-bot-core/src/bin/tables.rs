//! Prints the tables as JSON, for `codegen/build.mjs`.

use serde_json::{json, Value};
use slyng_bot_core::{abilities::ABILITIES, errors::GRANT_ERRORS, limits::*, ops::*, proto};

fn main() {
    let calls: Vec<Value> = proto::CALLS
        .iter()
        .map(|(name, request, response)| {
            let signed = Spec::of(name).map(|s| {
                json!({
                    "actions": s.actions, "kind": s.kind, "target": s.target, "fields": s.fields,
                    "asBot": s.signed_as_bot(),
                })
            });
            json!({
                "name": name, "request": request, "response": response,
                "read": is_read(name), "signed": signed,
            })
        })
        .collect();
    let limits: Vec<Value> = LIMITS
        .iter()
        .map(|(name, about, value)| json!({ "name": name, "about": about, "value": value }))
        .collect();
    let tables = json!({
        "calls": calls,
        "limits": limits,
        "permissions": PERMISSIONS,
        "fileTypes": FILE_TYPES,
        "events": EVENTS,
        "abilities": ABILITIES,
        "grantErrors": GRANT_ERRORS,
        "targets": TARGETS,
    });
    println!("{tables:#}");
}
