//! The live connection: picking up where it left off, and when to try again. The host owns the
//! stream and the timers, and tells what happened.

use crate::{
    errors::{status, Failure, Refusal},
    limits::LOGIN_ATTEMPTS,
};

/// Milliseconds.
pub struct Timing {
    pub silence: f64,
    pub backoff: f64,
    pub max_backoff: f64,
}

/// How a stream ended.
pub enum Ending {
    Closed,
    /// The server went quiet.
    Silent,
    /// The server said goodbye, and whether the bot may come back.
    Told {
        reason: String,
        reconnect: bool,
    },
    Refused {
        refusal: Refusal,
        token: String,
    },
}

#[derive(Debug, PartialEq)]
pub enum Then {
    /// Connect again after this many milliseconds.
    Again { attempt: u32, delay: f64 },
    /// No use trying again.
    GiveUp(Failure),
}

pub struct Session {
    timing: Timing,
    id: Option<String>,
    sequence: f64,
    attempt: u32,
    last_heard: f64,
}

impl Session {
    pub fn new(timing: Timing) -> Self {
        Session {
            timing,
            id: None,
            sequence: 0.,
            attempt: 0,
            last_heard: 0.,
        }
    }

    /// A new stream is open. What to say first: nothing, or the session to go on with and the last
    /// event that arrived.
    pub fn hello(&mut self, now: f64) -> Option<(String, f64)> {
        self.last_heard = now;
        self.id.clone().map(|id| (id, self.sequence))
    }

    /// Time for a heartbeat. False when nothing came for so long that the line must be dead.
    pub fn beat(&self, now: f64) -> bool {
        now - self.last_heard <= self.timing.silence
    }

    /// Everything as it is now. True if the bot was connected before, so that it missed something.
    pub fn ready(&mut self, id: String, sequence: f64, now: f64) -> bool {
        self.last_heard = now;
        self.attempt = 0;
        self.sequence = sequence;
        self.id.replace(id).is_some()
    }

    /// Nothing was missed: what happened in between follows.
    pub fn resumed(&mut self, now: f64) {
        self.last_heard = now;
        self.attempt = 0;
    }

    /// Anything else arrived. Whether it is new: after resuming, some come twice.
    pub fn received(&mut self, sequence: f64, now: f64) -> bool {
        self.last_heard = now;
        // Only a heartbeat has no number.
        if sequence == 0. {
            return true;
        }
        let new = sequence > self.sequence;
        if new {
            self.sequence = sequence;
        }
        new
    }

    /// `random` is from 0 to 1, to spread out bots that were cut off in the same second.
    pub fn ended(&mut self, ending: Ending, random: f64) -> Then {
        let was_ready = self.id.is_some();
        let mut asked = None;
        let failure = match ending {
            Ending::Closed => None,
            Ending::Silent => Some(Failure::new("timeout", "The server went quiet")),
            Ending::Told {
                reconnect: true, ..
            } => None,
            Ending::Told { reason, .. } => {
                let why = match reason.as_str() {
                    "" => "The server ended the connection",
                    why => why,
                };
                return Then::GiveUp(Failure::new("bad_token", why));
            }
            Ending::Refused { refusal, token } => {
                let failure = refusal.failure(&token);
                let refused = match refusal.status {
                    status::UNAUTHENTICATED | status::PERMISSION_DENIED => true,
                    // While a server restarts, whatever is in front of it may answer this.
                    status::UNIMPLEMENTED => !was_ready,
                    _ => false,
                };
                if refused {
                    return Then::GiveUp(failure);
                }
                asked = refusal.retry_after();
                Some(failure)
            }
        };
        self.attempt += 1;
        if !was_ready && self.attempt >= LOGIN_ATTEMPTS {
            return Then::GiveUp(failure.unwrap_or_else(|| {
                Failure::new("unavailable", "The server kept ending the connection")
            }));
        }
        let Timing {
            backoff,
            max_backoff,
            ..
        } = self.timing;
        let doubled = backoff * 2f64.powi(self.attempt as i32 - 1);
        let longest = doubled.min(max_backoff);
        Then::Again {
            attempt: self.attempt,
            delay: asked.unwrap_or_else(|| (longest * (0.5 + random / 2.)).round()),
        }
    }
}
