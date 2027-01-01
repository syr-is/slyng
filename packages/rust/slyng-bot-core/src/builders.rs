//! What a command, button, menu or form needs before it can be sent.

use serde_json::Value;

/// What is wrong with it, or nothing. `data` is JSON with the names of the TypeScript library.
pub fn check(what: &str, data: &str) -> Option<String> {
    let data: Value = serde_json::from_str(data).unwrap_or_default();
    let text = |name: &str| data[name].as_str().unwrap_or_default();
    let has = |name: &str| !text(name).is_empty();
    let none = |name: &str| data[name].as_array().is_none_or(Vec::is_empty);
    let wrong = match what {
        "Command" | "Subcommand" | "Option" => {
            let name = text("name");
            let fits = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_-".contains(&b);
            if !(1..=32).contains(&name.len()) || !name.bytes().all(fits) {
                return Some(format!("{what} name \"{name}\" may only have lowercase letters, numbers, - and _, up to 32"));
            }
            if text("description").trim().is_empty() {
                return Some(format!("{what} \"{name}\" needs a description"));
            }
            return None;
        }
        "Button" if !has("label") && !has("emoji") => "A button needs a label or an emoji",
        "Button" if (text("style") == "link") != has("url") || has("url") == has("customId") => {
            "A link button needs a url, any other a customId"
        }
        "Menu" if !has("customId") => "A menu needs a customId",
        "Menu" if none("options") => "A menu needs at least one option",
        "Form" if !has("customId") => "A form needs a customId",
        "Form" if text("title").trim().is_empty() => "A form needs a title",
        "Form" if none("fields") => "A form needs at least one field",
        _ => return None,
    };
    Some(wrong.into())
}
