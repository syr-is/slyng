//! The WebAssembly side: turns the records of `wit/core.wit` into the crate's own and back.

use std::cell::RefCell;

wit_bindgen::generate!({ world: "core", path: "wit" });

use crate::{
    address, builders, errors, grants, ops, retry, session, signing as sign, statements as st,
};
use exports::slyng::bot_core::{calls, live, signing, statements, types};

struct Core;
export!(Core);

fn failure(f: errors::Failure) -> types::Failure {
    types::Failure {
        code: f.code,
        message: f.message,
        grant_code: f.grant_code,
        reason: f.reason,
        missing: f.missing,
    }
}
fn refusal(r: types::Refusal) -> errors::Refusal {
    errors::Refusal {
        status: r.status,
        details: r.details,
        retry_after_ms: r.retry_after_ms,
        slyng_error: r.slyng_error,
        slyng_error_reason: r.slyng_error_reason,
        missing_permission: r.missing_permission,
        error_code: r.error_code,
    }
}
fn random<const N: usize>(bytes: Vec<u8>) -> [u8; N] {
    bytes.try_into().expect("the wrong amount of randomness")
}

impl calls::Guest for Core {
    fn after_failure(
        call: String,
        refused: types::Refusal,
        token: String,
        attempt: u32,
        may_drop_signature: bool,
    ) -> calls::Next {
        let refused = refusal(refused);
        match retry::after_failure(&call, &refused, &token, attempt, may_drop_signature) {
            retry::Next::Wait(ms) => calls::Next::Wait(ms),
            retry::Next::Unsigned => calls::Next::Unsigned,
            retry::Next::GiveUp(f) => calls::Next::GiveUp(failure(f)),
        }
    }
    fn describe(refused: types::Refusal, token: String) -> types::Failure {
        failure(refusal(refused).failure(&token))
    }
    fn check_address(
        scheme: String,
        host: String,
        port: String,
        allow_insecure: bool,
    ) -> Result<calls::Address, types::Failure> {
        address::check_address(&scheme, &host, &port, allow_insecure)
            .map(|(address, secure)| calls::Address { address, secure })
            .map_err(failure)
    }
    fn check_token(token: String) -> Result<String, types::Failure> {
        address::check_token(&token).map_err(failure)
    }
    fn check_built(what: String, data: String) -> Option<String> {
        builders::check(&what, &data)
    }
    fn source_hash() -> String {
        crate::SOURCE_HASH.into()
    }
}

struct Session(RefCell<session::Session>);

impl live::Guest for Core {
    type Session = Session;
}
impl live::GuestSession for Session {
    fn new(timing: live::Timing) -> Self {
        Session(RefCell::new(session::Session::new(session::Timing {
            silence: timing.silence,
            backoff: timing.backoff,
            max_backoff: timing.max_backoff,
        })))
    }
    fn hello(&self, now: f64) -> Option<live::Resume> {
        let last = self.0.borrow_mut().hello(now);
        last.map(|(session_id, last_sequence)| live::Resume {
            session_id,
            last_sequence,
        })
    }
    fn beat(&self, now: f64) -> bool {
        self.0.borrow().beat(now)
    }
    fn ready(&self, id: String, sequence: f64, now: f64) -> bool {
        self.0.borrow_mut().ready(id, sequence, now)
    }
    fn resumed(&self, now: f64) {
        self.0.borrow_mut().resumed(now)
    }
    fn received(&self, sequence: f64, now: f64) -> bool {
        self.0.borrow_mut().received(sequence, now)
    }
    fn ended(&self, ending: live::Ending, random: f64) -> live::Then {
        let ending = match ending {
            live::Ending::Closed => session::Ending::Closed,
            live::Ending::Silent => session::Ending::Silent,
            live::Ending::Told(live::Goodbye { reason, reconnect }) => {
                session::Ending::Told { reason, reconnect }
            }
            live::Ending::Refused(r) => session::Ending::Refused {
                refusal: refusal(r.refusal),
                token: r.token,
            },
        };
        match self.0.borrow_mut().ended(ending, random) {
            session::Then::Again { attempt, delay } => {
                live::Then::Again(live::Wait { attempt, delay })
            }
            session::Then::GiveUp(f) => live::Then::GiveUp(failure(f)),
        }
    }
}

fn identity(i: signing::Identity) -> sign::Identity {
    sign::Identity {
        did: i.did,
        grant: i.grant,
        site: i.site,
        key: i.key,
    }
}

impl signing::Guest for Core {
    fn new_key(entropy: Vec<u8>) -> String {
        crate::encoding::seed_to_text(&random(entropy))
    }
    fn public_key(key: String) -> Result<String, types::Failure> {
        sign::public_key(&key).map_err(failure)
    }
    fn signed_as_bot(call: String) -> bool {
        ops::Spec::of(&call).is_some_and(ops::Spec::signed_as_bot)
    }
    fn sign_call(
        call: String,
        request: Vec<u8>,
        who: signing::Identity,
        place: signing::Place,
        now: f64,
        entropy: Vec<u8>,
    ) -> Result<String, types::Failure> {
        let place = sign::Place {
            server_id: place.server_id,
            action: place.action,
            edits: place.edits,
        };
        let who = identity(who);
        sign::sign_call(&call, &request, &who, &place, now, &random(entropy)).map_err(failure)
    }
    fn key_proof(
        bot: String,
        site: String,
        challenge: String,
        key: String,
    ) -> Result<String, types::Failure> {
        grants::key_proof(&bot, &site, &challenge, &key).map_err(failure)
    }
    fn check_own_key(
        key: String,
        known: Option<String>,
        has_grant: bool,
    ) -> Result<(), types::Failure> {
        grants::check_own_key(&key, known.as_deref(), has_grant).map_err(failure)
    }
    fn ask(
        own: signing::Identity,
        options: String,
        now: f64,
        entropy: Vec<u8>,
    ) -> Result<signing::Question, types::Failure> {
        grants::ask(&identity(own), &options, now, &random(entropy))
            .map(|q| signing::Question {
                request: q.request,
                key: q.key,
                expires_at: q.expires_at,
            })
            .map_err(failure)
    }
    fn read_answer(
        state: String,
        grant: Option<String>,
        statement: Option<String>,
        key: String,
    ) -> Result<signing::Answer, types::Failure> {
        match grants::read_answer(&state, grant.as_deref(), statement.as_deref(), &key) {
            Ok(grants::Answer::Person(text)) => Ok(signing::Answer::Person(text)),
            Ok(grants::Answer::Grant(g)) => Ok(signing::Answer::Grant(signing::Grant {
                id: g.id,
                did: g.did,
                site: g.site,
                key: g.key,
                abilities: g.abilities,
                servers: g.servers,
                expires_at: g.expires_at,
            })),
            Err(f) => Err(failure(f)),
        }
    }
}

fn problem((code, message): st::Problem) -> statements::Problem {
    statements::Problem {
        code: code.into(),
        message: message.into(),
    }
}
fn kind(kind: statements::TokenKind) -> st::TokenKind {
    match kind {
        statements::TokenKind::Id => st::TokenKind::Id,
        statements::TokenKind::Logout => st::TokenKind::Logout,
    }
}
fn expected(e: statements::ExpectedToken) -> st::ExpectedToken {
    st::ExpectedToken {
        site: e.site,
        client_id: e.client_id,
        nonce: e.nonce,
    }
}

impl statements::Guest for Core {
    fn keys_are_stale(age: Option<f64>, has_key: bool) -> bool {
        st::keys_are_stale(age, has_key)
    }
    fn read_launch(
        statement: String,
        e: statements::ExpectedLaunch,
        now: f64,
    ) -> Result<String, statements::Problem> {
        let expected = st::ExpectedLaunch {
            site: e.site,
            audience: e.audience,
            bot: e.bot,
            nonce: e.nonce,
        };
        st::read_launch(&statement, &expected, now).map_err(problem)
    }
    fn verify_launch(statement: String, known: bool) -> Result<(), statements::Problem> {
        st::verify_launch(&statement, known).map_err(problem)
    }
    fn launch_keys(document: String) -> Vec<String> {
        st::launch_keys(&document)
    }
    fn read_token(
        token: String,
        of: statements::TokenKind,
        e: statements::ExpectedToken,
        now: f64,
    ) -> Result<String, statements::Problem> {
        st::read_token(&token, kind(of), &expected(e), now).map_err(problem)
    }
    fn verify_token(
        token: String,
        of: statements::TokenKind,
        e: statements::ExpectedToken,
        x: Option<String>,
    ) -> Result<String, statements::Problem> {
        st::verify_token(&token, kind(of), &expected(e), x.as_deref()).map_err(problem)
    }
    fn token_keys(jwks: String) -> Vec<statements::TokenKey> {
        let keys = st::token_keys(&jwks).into_iter();
        keys.map(|(kid, x)| statements::TokenKey { kid, x })
            .collect()
    }
}
