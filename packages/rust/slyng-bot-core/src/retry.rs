//! What to do about a call that failed.

use crate::{
    errors::{status::UNAVAILABLE, Failure, Refusal},
    limits::ATTEMPTS,
    ops::is_read,
};

#[derive(Debug, PartialEq)]
pub enum Next {
    /// The same again after this many milliseconds.
    Wait(f64),
    /// At once, but without the bot's own signature.
    Unsigned,
    GiveUp(Failure),
}

/// `attempt` counts from 1. `may_drop_signature` is for what a bot does as itself: that also works
/// without, and nothing was done yet. An edit a moment ago or a wrong clock is enough for a
/// signature not to fit. What it does for a person is never sent without.
pub fn after_failure(
    call: &str,
    refusal: &Refusal,
    token: &str,
    attempt: u32,
    may_drop_signature: bool,
) -> Next {
    let failure = refusal.failure(token);
    if may_drop_signature && failure.grant_code.is_some() {
        return Next::Unsigned;
    }
    // Only reads are tried again when the line broke: a message may have gone through.
    let wait = if is_read(call) && refusal.status == UNAVAILABLE {
        Some(250. * f64::from(1 << attempt.min(16)))
    } else {
        refusal.retry_after()
    };
    match wait {
        Some(wait) if attempt < ATTEMPTS => Next::Wait(wait),
        _ => Next::GiveUp(failure),
    }
}
