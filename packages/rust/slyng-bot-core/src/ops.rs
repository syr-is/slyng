//! The operation table: every call of the bot API, which of them can be signed, and how. The calls
//! themselves come from `bot.proto`.

use crate::{abilities::is_in_servers, proto::CALLS, wire};
use serde_json::{json, Map, Value};

/// A call that can be done for someone. The same as `calls.ts` of key-trees, which the site uses.
pub struct Spec {
    pub call: &'static str,
    /// The abilities it can be done with. Which ones fit depends on the place.
    pub actions: &'static [&'static str],
    /// Which of the things that the ability covers.
    pub kind: &'static str,
    /// The fields of the request that name what it is about, apart from the server.
    pub target: &'static [&'static str],
    /// The fields that are signed.
    pub fields: &'static [&'static str],
}
const fn spec(
    call: &'static str,
    actions: &'static [&'static str],
    kind: &'static str,
    target: &'static [&'static str],
    fields: &'static [&'static str],
) -> Spec {
    Spec {
        call,
        actions,
        kind,
        target,
        fields,
    }
}

/// What a target can name, and the field of the request that holds it.
pub const TARGETS: &[(&str, &str)] = &[
    ("server", "server_id"),
    ("channel", "channel_id"),
    ("message", "message_id"),
    ("member", "user_id"),
    ("category", "category_id"),
    ("role", "role_id"),
];

const SEND: &[&str] = &["messages.send", "dms.send"];
const READ: &[&str] = &["messages.read", "dms.read"];
const MESSAGES: &[&str] = &["messages.moderate"];
const MEMBERS: &[&str] = &["members.moderate"];
const MANAGE: &[&str] = &["servers.manage"];
const AT: &[&str] = &["channel", "message"];
const BODY: &[&str] = &["content", "attachments", "embeds", "components", "reply_to"];
const ROLE: &[&str] = &["name", "color", "permissions_allow", "permissions_deny"];

#[rustfmt::skip]
pub const SPECS: &[Spec] = &[
    spec("SendMessage", SEND, "send", &["channel"], BODY),
    spec("EditMessage", SEND, "edit", AT, BODY),
    // Their own, which this bot sent for them, or somebody else's.
    spec("DeleteMessage", &["messages.send", "dms.send", "messages.moderate"], "delete", AT, &[]),
    spec("PinMessage", MESSAGES, "pin", AT, &[]),
    spec("UnpinMessage", MESSAGES, "unpin", AT, &[]),
    // The field `kind` of a reaction is signed as `type`.
    spec("AddReaction", &["reactions.add"], "add", AT, &["value", "type", "image_url"]),
    spec("RemoveReaction", &["reactions.remove"], "remove", AT, &["value"]),
    spec("VotePoll", &["reactions.vote"], "vote", AT, &["options"]),
    spec("CreateThread", &["threads.manage"], "create", AT, &["name"]),
    spec("UpdateThread", &["threads.manage"], "update", &["channel"], &["name", "archived"]),
    spec("ListMessages", READ, "list", &["channel"], &["limit", "before", "after"]),
    spec("GetMessage", READ, "get", AT, &[]),
    spec("ListPins", READ, "pins", &["channel"], &[]),
    spec("ListDirectMessages", &["dms.read"], "conversations", &[], &[]),
    spec("OpenDirectMessage", &["dms.send"], "open", &["member"], &[]),
    spec("KickMember", MEMBERS, "kick", &["member"], &["reason"]),
    spec("BanMember", MEMBERS, "ban", &["member"], &["reason", "delete_seconds"]),
    spec("UnbanMember", MEMBERS, "unban", &["member"], &[]),
    spec("TimeoutMember", MEMBERS, "timeout", &["member"], &["reason", "seconds"]),
    spec("RemoveTimeout", MEMBERS, "end_timeout", &["member"], &[]),
    spec("ListServers", &["servers.read"], "list", &[], &[]),
    spec("UpdateServer", MANAGE, "update_server", &[], &["name", "icon_url", "banner_url", "description"]),
    spec("CreateChannel", MANAGE, "create_channel", &[], &["name", "type", "category_id"]),
    spec("UpdateChannel", MANAGE, "update_channel", &["channel"], &["name", "topic", "category_id", "slow_mode_seconds"]),
    spec("DeleteChannel", MANAGE, "delete_channel", &["channel"], &[]),
    spec("ReorderChannels", MANAGE, "reorder_channels", &[], &["ids", "category_id"]),
    spec("CreateCategory", MANAGE, "create_category", &[], &["name"]),
    spec("UpdateCategory", MANAGE, "update_category", &["category"], &["name"]),
    spec("DeleteCategory", MANAGE, "delete_category", &["category"], &[]),
    spec("CreateRole", MANAGE, "create_role", &[], ROLE),
    spec("UpdateRole", MANAGE, "update_role", &["role"], ROLE),
    spec("DeleteRole", MANAGE, "delete_role", &["role"], &[]),
];

impl Spec {
    pub fn of(call: &str) -> Option<&'static Spec> {
        SPECS.iter().find(|spec| spec.call == call)
    }

    /// The ability that fits best. Where nothing does, the site says so better than we could.
    pub fn action(&self, in_server: bool) -> &'static str {
        let fits = |action: &&&str| {
            if in_server {
                !action.starts_with("dms.")
            } else {
                !is_in_servers(action)
            }
        };
        self.actions.iter().find(fits).unwrap_or(&self.actions[0])
    }

    /// Whether a bot with a key signs it when it acts as itself: whatever changes something.
    pub fn signed_as_bot(&self) -> bool {
        !self.call.starts_with("Get") && !self.call.starts_with("List") && self.call != "VotePoll"
    }

    /// The body that is signed. `edits` is the action behind a message before it is edited.
    pub fn body(&self, fields: &Map<String, Value>, edits: Option<&str>) -> Value {
        let list = |name: &str| fields.get(name).cloned().unwrap_or_else(|| json!([]));
        let mut body = Map::new();
        if matches!(self.call, "SendMessage" | "EditMessage") {
            let content = fields.get("content").cloned();
            body.insert("content".into(), content.unwrap_or_else(|| "".into()));
            for name in ["attachments", "embeds", "components", "reply_to"] {
                body.insert(name.into(), list(name));
            }
            if self.call == "EditMessage" {
                body.insert("edits".into(), json!(edits));
            }
        } else if self.actions == MEMBERS {
            // What was left out is null.
            for name in ["reason", "seconds", "delete_seconds"] {
                let said = fields.get(name).filter(|said| said.as_str() != Some(""));
                body.insert(name.into(), said.cloned().unwrap_or_default());
            }
        } else {
            for &name in self.fields {
                let value = match name {
                    "type" if self.call == "AddReaction" => Some(
                        fields
                            .get("kind")
                            .cloned()
                            .unwrap_or_else(|| "unicode".into()),
                    ),
                    // Over HTTP it is in the address, where everything is text.
                    "limit" => fields.get(name).map(|limit| limit.to_string().into()),
                    _ => fields.get(name).cloned(),
                };
                if let Some(value) = value {
                    body.insert(name.into(), value);
                }
            }
        }
        body.insert("kind".into(), self.kind.into());
        body.into()
    }
}

/// The fields of a request, from its bytes.
pub fn request_fields(call: &str, bytes: &[u8]) -> Option<Map<String, Value>> {
    let (_, request, _) = CALLS.iter().find(|(name, ..)| *name == call)?;
    wire::read(request, bytes)
}

/// Asking twice does no harm.
pub fn is_read(call: &str) -> bool {
    ["Get", "List", "Search"]
        .iter()
        .any(|start| call.starts_with(start))
}
