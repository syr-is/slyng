//! What a grant can allow. The same as `abilities.ts` of key-trees; a test compares the two.

/// Each ability, and whether it is used in servers, so that a grant can limit it to some of them.
pub const ABILITIES: &[(&str, bool)] = &[
    ("servers.read", false),
    ("messages.send", true),
    ("reactions.*", true),
    ("threads.manage", true),
    ("messages.read", true),
    ("dms.read", false),
    ("dms.send", false),
    ("messages.moderate", true),
    ("members.moderate", true),
    ("servers.manage", true),
];

/// Too powerful to be given by accident, so no pattern covers them.
const NAMED_ONLY: [&str; 2] = ["tree.publish", "credentials.issue"];

/// `*` covers all, `messages.*` covers `messages.send`.
pub fn covers(wide: &str, narrow: &str) -> bool {
    wide == narrow
        || (!NAMED_ONLY.contains(&narrow)
            && (wide == "*"
                || wide
                    .strip_suffix('*')
                    .is_some_and(|start| start.ends_with('.') && narrow.starts_with(start))))
}

/// Whether `servers` in a grant has a say in this. What isn't known counts as yes.
pub fn is_in_servers(action: &str) -> bool {
    ABILITIES
        .iter()
        .find(|(id, _)| covers(id, action))
        .is_none_or(|(_, in_servers)| *in_servers)
}
