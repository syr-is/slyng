//! Gets everyone's media key to everyone else in a call, as
//! `packages/ts/call-keys/src/exchange.ts` does: who is here, when to change
//! our key, and asking again for keys that got lost.
//!
//! It has no clock and no connection. Whoever uses it says what time it is and
//! carries out what it wants done.

use std::collections::VecDeque;
use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::keys::{call_code, hash_of, KeyPair, MediaKey, Receiver};

const KEY_TOPIC: &str = "slyng.call-key.v2";
/// Our ML-KEM key, which others need before they can seal theirs for us.
const PQ_KEY_TOPIC: &str = "slyng.call-key.pq";
const ASK_TOPIC: &str = "slyng.call-key.ask";
/// What can be asked for.
const MEDIA_KEY: u8 = 1;
const PQ_KEY: u8 = 2;
/// Time for a new key to arrive before we start using it.
const HEAD_START: Duration = Duration::from_millis(400);
const ASK_EVERY: Duration = Duration::from_secs(1);

/// Someone else in the call.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Member {
    pub did: String,
    /// False when their app didn't send its keys, so they can't hear anyone.
    pub has_key: bool,
    /// We have what we need to hear them.
    pub ready: bool,
}

/// What has to be done, in this order.
#[derive(Debug)]
pub enum Act {
    /// Reliably, to one person. May fail: whoever misses a key asks again.
    Send {
        to: String,
        topic: &'static str,
        data: Vec<u8>,
    },
    /// Encrypt what we send with this from now on.
    OwnKey(MediaKey),
    /// Open what this person sends with this.
    TheirKey(String, MediaKey),
    Members(Vec<Member>),
    /// The digits to compare, empty until someone else is here.
    Code(Vec<String>),
}

struct Peer {
    sid: String,
    public_key: String,
    pq_key_hash: String,
    /// None until it arrived and matched the hash.
    kem_key: Option<Vec<u8>>,
    epoch: Option<u32>,
    /// Something they sent couldn't be decrypted, so ask for their key again.
    missed: bool,
    /// Our latest key is for them too. Someone newer has to wait for the next.
    is_recipient: bool,
}

pub struct Exchange {
    call: String,
    did: String,
    pair: Arc<KeyPair>,
    /// Everyone the server says is here with the `sid` of their visit, with or
    /// without a key, in the order they came.
    present: Vec<(String, String)>,
    peers: Vec<(String, Peer)>,
    latest: MediaKey,
    /// When to start using `latest`, if we aren't yet.
    change_at: Option<Instant>,
    change_again: bool,
    ask_at: Instant,
    acts: VecDeque<Act>,
}

/// None unless there are both. A call with one of them would only look protected.
fn keys_of(metadata: &str) -> Option<(String, String)> {
    let said: serde_json::Value = serde_json::from_str(metadata).ok()?;
    let text = |name: &str| said.get(name)?.as_str().map(String::from);
    Some((text("public_key")?, text("pq_key_hash")?))
}

impl Exchange {
    /// Before connecting, so nothing can be sent without a key.
    pub fn new(call: &str, did: &str, pair: Arc<KeyPair>, now: Instant) -> Self {
        let latest = MediaKey::new(0);
        Self {
            call: call.into(),
            did: did.into(),
            pair,
            present: Vec::new(),
            peers: Vec::new(),
            change_at: None,
            change_again: false,
            ask_at: now + ASK_EVERY,
            acts: VecDeque::from([Act::OwnKey(latest.clone())]),
            latest,
        }
    }

    pub fn next(&mut self) -> Option<Act> {
        self.acts.pop_front()
    }

    /// When to call `tick`.
    pub fn wake(&self) -> Instant {
        self.change_at.map_or(self.ask_at, |at| at.min(self.ask_at))
    }

    pub fn tick(&mut self, now: Instant) {
        if self.change_at.is_some_and(|at| at <= now) {
            self.change_at = None;
            self.acts.push_back(Act::OwnKey(self.latest.clone()));
            if std::mem::take(&mut self.change_again) {
                self.change_key(now);
            }
        }
        if self.ask_at <= now {
            self.ask_at = now + ASK_EVERY;
            self.ask();
        }
    }

    /// We are in, along with these people who were here already.
    pub fn connected<'a>(&mut self, people: impl IntoIterator<Item = (&'a str, &'a str, &'a str)>) {
        for (did, sid, metadata) in people {
            self.meet(did, sid, metadata);
        }
        for (_, peer) in &mut self.peers {
            peer.is_recipient = true;
        }
        // Sends our ML-KEM key along: nobody can answer without it.
        self.ask();
        self.publish();
    }

    /// Keys may have been sent while we were away.
    pub fn reconnected(&mut self) {
        for (_, peer) in &mut self.peers {
            peer.missed = true;
        }
        self.ask();
    }

    pub fn joined(&mut self, did: &str, sid: &str, metadata: &str, now: Instant) {
        self.meet(did, sid, metadata);
        // At once, so that keys can go both ways as soon as they are in.
        if self.peer(did).is_some() {
            self.send_pq_key(did);
            self.send(did, ASK_TOPIC, vec![PQ_KEY]);
        }
        self.publish();
        self.change_key(now);
    }

    pub fn left(&mut self, did: &str, sid: &str, now: Instant) {
        // Someone who rejoined may already be back under the same name.
        self.present
            .retain(|(own, visit)| !(own == did && visit == sid));
        self.peers
            .retain(|(own, peer)| !(own == did && peer.sid == sid));
        self.publish();
        self.change_key(now);
    }

    /// Something from this person couldn't be decrypted.
    pub fn missed(&mut self, did: &str) {
        if let Some(peer) = self.peer(did) {
            peer.missed = true;
        }
    }

    /// A data message. Ones about something else are ignored.
    pub fn receive(&mut self, from: &str, topic: &str, message: &[u8]) {
        if self.peer(from).is_none() {
            return;
        }
        match topic {
            KEY_TOPIC => self.accept(from, message),
            PQ_KEY_TOPIC => self.accept_pq_key(from, message),
            ASK_TOPIC if message.first() == Some(&PQ_KEY) => self.send_pq_key(from),
            ASK_TOPIC => self.send_key(from),
            _ => {}
        }
    }

    fn peer(&mut self, did: &str) -> Option<&mut Peer> {
        let found = self.peers.iter_mut().find(|(own, _)| own == did);
        found.map(|(_, peer)| peer)
    }

    fn meet(&mut self, did: &str, sid: &str, metadata: &str) {
        if did == self.did {
            return;
        }
        match self.present.iter_mut().find(|(own, _)| own == did) {
            Some((_, visit)) => *visit = sid.into(),
            None => self.present.push((did.into(), sid.into())),
        }
        if self.peer(did).is_some_and(|peer| peer.sid == sid) {
            return;
        }
        let Some((public_key, pq_key_hash)) = keys_of(metadata) else {
            return;
        };
        let new = Peer {
            sid: sid.into(),
            public_key,
            pq_key_hash,
            kem_key: None,
            epoch: None,
            missed: false,
            is_recipient: false,
        };
        match self.peer(did) {
            Some(peer) => *peer = new,
            None => self.peers.push((did.into(), new)),
        }
    }

    /// A new key for the people here now, so those who left can't listen on.
    fn change_key(&mut self, now: Instant) {
        if self.change_at.is_some() {
            self.change_again = true;
            return;
        }
        self.latest = MediaKey::new(self.latest.epoch + 1);
        self.change_at = Some(now + HEAD_START);
        for (_, peer) in &mut self.peers {
            peer.is_recipient = true;
        }
        for did in self.dids() {
            self.send_key(&did);
        }
    }

    fn dids(&self) -> Vec<String> {
        self.peers.iter().map(|(did, _)| did.clone()).collect()
    }

    /// Our latest key, if it is for them. They get it once their ML-KEM key is here.
    fn send_key(&mut self, did: &str) {
        let Some((_, peer)) = self.peers.iter().find(|(own, _)| own == did) else {
            return;
        };
        let (Some(kem_key), true) = (&peer.kem_key, peer.is_recipient) else {
            return;
        };
        let to = Receiver {
            public_key: &peer.public_key,
            kem_key,
        };
        // A bad key only means they never get ours.
        let sealed = self
            .pair
            .seal_media_key(&to, &self.call, &self.did, &self.latest);
        if let Ok(sealed) = sealed {
            self.send(did, KEY_TOPIC, sealed);
        }
    }

    fn send_pq_key(&mut self, did: &str) {
        let key = self.pair.kem_key.clone();
        self.send(did, PQ_KEY_TOPIC, key);
    }

    /// The hash came with them from the server, and is part of the code to compare.
    fn accept_pq_key(&mut self, from: &str, message: &[u8]) {
        let Some(peer) = self.peer(from) else { return };
        if peer.kem_key.is_none() && hash_of(message) == peer.pq_key_hash {
            peer.kem_key = Some(message.to_vec());
            self.send_key(from);
        }
    }

    fn accept(&mut self, from: &str, message: &[u8]) {
        let (pair, call) = (self.pair.clone(), self.call.clone());
        let Some(peer) = self.peer(from) else { return };
        // Otherwise not sealed for us, or tampered with on the way.
        let Ok(key) = pair.open_media_key(&peer.public_key, &call, from, message) else {
            return;
        };
        if peer.epoch.is_some_and(|epoch| key.epoch < epoch) {
            return;
        }
        peer.epoch = Some(key.epoch);
        peer.missed = false;
        self.acts.push_back(Act::TheirKey(from.into(), key));
        self.publish();
    }

    /// Messages can be lost while someone is still connecting.
    fn ask(&mut self) {
        for did in self.dids() {
            let Some(peer) = self.peer(&did) else {
                continue;
            };
            let (has_kem_key, ready) = (peer.kem_key.is_some(), peer.epoch.is_some());
            let has_all = ready && !peer.missed;
            if !has_kem_key {
                self.send(&did, ASK_TOPIC, vec![PQ_KEY]);
            }
            if has_all {
                continue;
            }
            // Without a key from them, ours may not have arrived either.
            if !ready {
                self.send_pq_key(&did);
            }
            self.send(&did, ASK_TOPIC, vec![MEDIA_KEY]);
        }
    }

    fn send(&mut self, to: &str, topic: &'static str, data: Vec<u8>) {
        let to = to.into();
        self.acts.push_back(Act::Send { to, topic, data });
    }

    /// Report who is here and the code that goes with them.
    fn publish(&mut self) {
        let member = |(did, _): &(String, String)| {
            let peer = self.peers.iter().find(|(own, _)| own == did);
            Member {
                did: did.clone(),
                has_key: peer.is_some(),
                ready: peer.is_some_and(|(_, peer)| peer.epoch.is_some()),
            }
        };
        let members = self.present.iter().map(member).collect();
        self.acts.push_back(Act::Members(members));
        let code = if self.peers.is_empty() {
            Vec::new()
        } else {
            let pair = &self.pair;
            let own = (&self.did[..], &pair.public_key[..], &pair.pq_key_hash[..]);
            let theirs = self.peers.iter();
            let theirs =
                theirs.map(|(did, peer)| (&did[..], &peer.public_key[..], &peer.pq_key_hash[..]));
            call_code(std::iter::once(own).chain(theirs))
        };
        self.acts.push_back(Act::Code(code));
    }
}

/// The tests of `exchange.test.ts`, in time that only passes when we say so.
#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    struct Person {
        did: String,
        sid: String,
        metadata: String,
        exchange: Exchange,
        own: Option<MediaKey>,
        keys: HashMap<String, MediaKey>,
        members: Vec<Member>,
        code: Vec<String>,
    }

    type Lose = Box<dyn FnMut(&str, &str) -> bool>;
    type Change = Box<dyn Fn(&str, Vec<u8>) -> Vec<u8>>;

    /// A call without LiveKit: messages go straight to whoever they are for.
    struct FakeCall {
        now: Instant,
        people: Vec<Person>,
        lose: Lose,
        change: Change,
        sealed: usize,
    }

    enum Keys {
        Both,
        OldApp,
        None,
    }

    impl FakeCall {
        fn new() -> Self {
            Self {
                now: Instant::now(),
                people: Vec::new(),
                lose: Box::new(|_, _| false),
                change: Box::new(|_, data| data),
                sealed: 0,
            }
        }

        fn join(&mut self, did: &str) {
            self.join_as(did, "1", Keys::Both);
        }

        fn join_as(&mut self, did: &str, sid: &str, keys: Keys) {
            let pair = Arc::new(KeyPair::new().unwrap());
            let metadata = match keys {
                Keys::Both => {
                    serde_json::json!({ "public_key": pair.public_key, "pq_key_hash": pair.pq_key_hash })
                }
                Keys::OldApp => serde_json::json!({ "public_key": pair.public_key }),
                Keys::None => serde_json::Value::Null,
            };
            let mut exchange = Exchange::new("call", did, pair, self.now);
            let others = self.people.iter();
            exchange.connected(others.map(|o| (&o.did[..], &o.sid[..], &o.metadata[..])));
            let metadata = metadata.to_string();
            for other in &mut self.people {
                other.exchange.joined(did, sid, &metadata, self.now);
            }
            self.people.push(Person {
                did: did.into(),
                sid: sid.into(),
                metadata,
                exchange,
                own: None,
                keys: HashMap::new(),
                members: Vec::new(),
                code: Vec::new(),
            });
            self.deliver();
        }

        fn leave(&mut self, did: &str, sid: &str) -> Person {
            let at = self
                .people
                .iter()
                .position(|p| p.did == did && p.sid == sid);
            let gone = self.people.remove(at.unwrap());
            for other in &mut self.people {
                other.exchange.left(did, sid, self.now);
            }
            self.deliver();
            gone
        }

        fn deliver(&mut self) {
            while let Some((at, act)) = self
                .people
                .iter_mut()
                .enumerate()
                .find_map(|(at, person)| Some((at, person.exchange.next()?)))
            {
                let person = &mut self.people[at];
                match act {
                    Act::OwnKey(key) => person.own = Some(key),
                    Act::TheirKey(did, key) => drop(person.keys.insert(did, key)),
                    Act::Members(members) => person.members = members,
                    Act::Code(code) => person.code = code,
                    Act::Send { to, topic, data } => {
                        self.sealed += usize::from(topic == KEY_TOPIC);
                        if (self.lose)(&to, topic) {
                            continue;
                        }
                        let (from, data) = (person.did.clone(), (self.change)(topic, data));
                        // The server gives it to whoever came last under that name.
                        if let Some(to) = self.people.iter_mut().rev().find(|p| p.did == to) {
                            to.exchange.receive(&from, topic, &data);
                        }
                    }
                }
            }
        }

        fn pass(&mut self, ms: u64) {
            let end = self.now + Duration::from_millis(ms);
            loop {
                let next = self.people.iter().map(|p| p.exchange.wake()).min();
                let Some(next) = next.filter(|at| *at <= end) else {
                    break;
                };
                self.now = next;
                for person in &mut self.people {
                    person.exchange.tick(next);
                }
                self.deliver();
            }
            self.now = end;
        }

        fn get(&self, did: &str) -> &Person {
            self.people.iter().rev().find(|p| p.did == did).unwrap()
        }

        fn hears(&self, listener: &str, speaker: &str) -> bool {
            let speaking = self.get(speaker).own.as_ref();
            self.get(listener).keys.get(speaker) == speaking && speaking.is_some()
        }
    }

    #[test]
    fn gives_everyone_the_key_the_others_are_using() {
        let mut call = FakeCall::new();
        call.join("maren");
        call.join("teo");
        call.pass(400);
        assert!(call.hears("maren", "teo") && call.hears("teo", "maren"));
        assert_eq!(call.get("maren").code.len(), 6);
        assert_eq!(call.get("teo").code, call.get("maren").code);
        let teo = Member {
            did: "teo".into(),
            has_key: true,
            ready: true,
        };
        assert_eq!(call.get("maren").members, [teo]);
    }

    #[test]
    fn changes_keys_when_someone_joins_and_when_they_leave() {
        let mut call = FakeCall::new();
        let epoch = |call: &FakeCall, did: &str| call.get(did).own.as_ref().unwrap().epoch;
        call.join("maren");
        call.join("teo");
        // Not before the others had time to get it.
        call.pass(399);
        assert_eq!(epoch(&call, "maren"), 0);
        call.pass(1);
        assert_eq!(epoch(&call, "maren"), 1);
        call.join("priya");
        call.pass(400);
        assert_eq!(epoch(&call, "maren"), 2);
        assert!(call.hears("priya", "maren"));
        let priya = call.leave("priya", "1");
        call.pass(400);
        assert_eq!(epoch(&call, "maren"), 3);
        assert!(call.hears("teo", "maren") && call.hears("maren", "teo"));
        assert_eq!(priya.keys["maren"].epoch, 2);
    }

    #[test]
    fn asks_again_for_what_got_lost() {
        for topic in [KEY_TOPIC, PQ_KEY_TOPIC, ASK_TOPIC] {
            let mut call = FakeCall::new();
            let mut lost = 0;
            call.lose = Box::new(move |_, of| {
                lost += usize::from(of == topic);
                of == topic && lost <= 4
            });
            call.join("maren");
            call.join("teo");
            call.pass(5000);
            assert!(call.hears("maren", "teo"), "{topic}");
            assert!(call.hears("teo", "maren"), "{topic}");
        }
    }

    #[test]
    fn asks_again_after_coming_back() {
        let mut call = FakeCall::new();
        call.join("maren");
        call.join("teo");
        call.pass(1000);
        call.lose = Box::new(|to, _| to == "maren");
        call.join("priya");
        call.pass(1000);
        call.lose = Box::new(|_, _| false);
        assert!(!call.hears("maren", "teo"));
        call.people[0].exchange.reconnected();
        call.deliver();
        assert!(call.hears("maren", "teo"));
    }

    #[test]
    fn sends_nothing_to_an_ml_kem_key_that_differs_from_its_hash() {
        let mut call = FakeCall::new();
        let planted = KeyPair::new().unwrap().kem_key;
        call.change = Box::new(move |topic, data| match topic {
            PQ_KEY_TOPIC => planted.clone(),
            _ => data,
        });
        call.join("maren");
        call.join("teo");
        call.pass(3000);
        assert_eq!(call.get("maren").own.as_ref().unwrap().epoch, 1);
        assert_eq!(call.sealed, 0);
        assert!(call.get("maren").keys.is_empty() && call.get("teo").keys.is_empty());
        // The same people once the server stops.
        call.change = Box::new(|_, data| data);
        call.pass(1000);
        assert!(call.hears("teo", "maren"));
    }

    #[test]
    fn settles_after_people_came_and_went_quickly() {
        let mut call = FakeCall::new();
        call.join("maren");
        call.join("teo");
        for visit in 0..6 {
            let sid = format!("visit-{visit}");
            call.join_as("priya", &sid, Keys::Both);
            call.pass(60 * (visit % 2));
            call.leave("priya", &sid);
        }
        call.join("priya");
        call.pass(1300);
        for a in ["maren", "teo", "priya"] {
            for b in ["maren", "teo", "priya"] {
                assert!(a == b || call.hears(a, b), "{a} {b}");
            }
        }
        assert_eq!(call.get("priya").code, call.get("maren").code);
    }

    #[test]
    fn sends_nothing_to_someone_without_both_keys() {
        for keys in [Keys::OldApp, Keys::None] {
            let mut call = FakeCall::new();
            call.join("maren");
            call.join_as("stranger", "1", keys);
            call.pass(3000);
            let maren = call.get("maren");
            assert!(!maren.members[0].has_key && !maren.members[0].ready);
            assert!(maren.code.is_empty());
            assert_eq!(call.sealed, 0);
        }
    }

    #[test]
    fn keeps_someone_who_is_back_before_their_old_connection_is_gone() {
        let mut call = FakeCall::new();
        call.join("maren");
        call.join_as("teo", "first", Keys::Both);
        call.join_as("teo", "second", Keys::Both);
        call.leave("teo", "first");
        call.pass(1500);
        assert!(call.hears("maren", "teo") && call.hears("teo", "maren"));
        assert_eq!(call.get("maren").members.len(), 1);
    }
}
