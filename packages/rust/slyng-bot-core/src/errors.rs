//! The error model: one code for each thing that can go wrong, the same in every language.

/// What a host throws. With `grant_code` it is a `GrantError`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Failure {
    pub code: String,
    pub message: String,
    pub grant_code: Option<String>,
    /// More about what was wrong, for finding the mistake.
    pub reason: Option<String>,
    /// For `forbidden`: the permission that would have allowed it.
    pub missing: Option<String>,
}
impl Failure {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Failure {
            code: code.into(),
            message: message.into(),
            ..Default::default()
        }
    }
}

pub const BAD_KEY: &str = "The key should look like slyng_key_…, from newBotKey()";

/// Why something that someone else allowed can't be done. The same as `errors.ts` of key-trees.
pub const GRANT_ERRORS: &[(&str, &str)] = &[
    ("grant_revoked", "This permission was ended"),
    ("grant_expired", "This permission has run out"),
    ("grant_not_found", "This site doesn't know this permission"),
    ("grant_wrong_site", "This permission is for another site"),
    ("ability_missing", "The permission doesn't cover this"),
    ("person_not_allowed", "The person can't do this either"),
    (
        "server_not_allowed",
        "This server doesn't let this bot act for members",
    ),
    (
        "status_unknown",
        "Couldn't check the permission. Try again later",
    ),
    ("request_refused", "The person said no"),
    ("action_invalid", "The signature doesn't fit what was sent"),
    ("action_repeated", "This was already done. Sign it again"),
];

/// gRPC's own codes, by number.
pub mod status {
    pub const CANCELLED: u32 = 1;
    pub const INVALID_ARGUMENT: u32 = 3;
    pub const DEADLINE_EXCEEDED: u32 = 4;
    pub const NOT_FOUND: u32 = 5;
    pub const ALREADY_EXISTS: u32 = 6;
    pub const PERMISSION_DENIED: u32 = 7;
    pub const RESOURCE_EXHAUSTED: u32 = 8;
    pub const FAILED_PRECONDITION: u32 = 9;
    pub const ABORTED: u32 = 10;
    pub const OUT_OF_RANGE: u32 = 11;
    pub const UNIMPLEMENTED: u32 = 12;
    pub const UNAVAILABLE: u32 = 14;
    pub const UNAUTHENTICATED: u32 = 16;
}

fn code_of(status: u32) -> &'static str {
    use status::*;
    match status {
        CANCELLED => "destroyed",
        INVALID_ARGUMENT | OUT_OF_RANGE | FAILED_PRECONDITION => "invalid",
        DEADLINE_EXCEEDED => "timeout",
        NOT_FOUND => "not_found",
        ALREADY_EXISTS | ABORTED => "conflict",
        PERMISSION_DENIED => "forbidden",
        RESOURCE_EXHAUSTED => "rate_limited",
        UNIMPLEMENTED => "no_bot_api",
        UNAVAILABLE => "unavailable",
        UNAUTHENTICATED => "bad_token",
        _ => "server_error",
    }
}

/// An answer that isn't one: the gRPC status and what came with it.
#[derive(Debug, Clone, Default)]
pub struct Refusal {
    pub status: u32,
    pub details: String,
    /// The metadata of the same names, as text.
    pub retry_after_ms: Option<String>,
    pub error_code: Option<String>,
    pub slyng_error: Option<String>,
    pub slyng_error_reason: Option<String>,
    pub missing_permission: Option<String>,
}

impl Refusal {
    /// How long the server asked us to wait, if it did.
    pub fn retry_after(&self) -> Option<f64> {
        if self.status != status::RESOURCE_EXHAUSTED {
            return None;
        }
        let ms: f64 = self.retry_after_ms.as_ref()?.trim().parse().ok()?;
        (ms.is_finite() && ms >= 0.).then_some(ms)
    }

    /// In words that are safe to show: the token is taken out wherever it appears.
    pub fn failure(&self, token: &str) -> Failure {
        // Said in so many words when the kind of refusal isn't enough to go by.
        let code = match self.error_code.as_deref() {
            Some("too_many_calls") => "too_many_calls",
            _ => code_of(self.status),
        };
        let mut said = match self.details.as_str() {
            "" => "The server had a problem".to_string(),
            details if token.is_empty() => details.to_string(),
            details => details.replace(token, "[token]"),
        };
        // gRPC's own words for this are hard to read.
        if said.starts_with("No connection established") || said.starts_with("failed to connect") {
            said = match reason(&said) {
                Some(why) => format!("The server can't be reached: {why}"),
                None => "The server can't be reached".to_string(),
            };
        }
        let about = self.slyng_error.as_deref();
        if let Some((about, _)) = GRANT_ERRORS.iter().find(|(id, _)| Some(*id) == about) {
            return Failure {
                code: if code == "bad_token" {
                    "forbidden"
                } else {
                    code
                }
                .into(),
                message: said,
                grant_code: Some((*about).into()),
                reason: self.slyng_error_reason.clone(),
                missing: None,
            };
        }
        let message = match code {
            "no_bot_api" => "This server has no bot API, or not this part of it. Check the url and the server's version",
            "bad_token" => "The token was not accepted. It may be wrong or revoked",
            "timeout" => "The server took too long to answer",
            _ => &said,
        };
        Failure {
            missing: self.missing_permission.clone(),
            ..Failure::new(code, message)
        }
    }
}

/// The part after "Last error:", which is where grpc-js and gRPC C++ say why.
fn reason(said: &str) -> Option<&str> {
    let start = ["Last error: ", "last error: "]
        .iter()
        .find_map(|mark| said.find(mark).map(|at| at + mark.len()))?;
    let why = said[start..].split("Resolution note:").next()?;
    let why = why.strip_prefix("Error: ").unwrap_or(why).trim_end();
    let why = why.trim_end_matches('.').trim_end();
    (!why.is_empty()).then_some(why)
}
