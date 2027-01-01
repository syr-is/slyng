//! An encrypted Slyng call, as a bot takes part in it. All of it runs in one
//! task, and a `Call` is a handle to that.

use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use livekit_protocol::TrackSource;
use serde_json::Value;
use str0m::rtp::RtpPacket;
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinHandle;

use crate::exchange::{Act, Exchange, Member};
use crate::frame::{vp8_clear, Codec, Frame, Opener, Sealer};
use crate::keys::{KeyPair, StreamBox};
use crate::livekit::{Access, GetAccess, Heard, Listen, LiveKit, Refusal, Remote, Track, Woken};
use crate::peer::Travel;
use crate::player::Slot;
use crate::stats::Stats;
use crate::vp8::Assembler;

/// Waiting times between attempts to get back in, the last one over and over.
const RETRY: [u64; 5] = [0, 1000, 2000, 4000, 5000];
/// After this long without getting back in, give up.
const GIVE_UP: Duration = Duration::from_secs(5 * 60);
/// More frames than this on their way out, and the connection can't keep up.
const MAX_LEAVING: usize = 256;
/// Whoever leaves waits no longer than this for the server to hear of it.
const LEAVE_WITHIN: Duration = Duration::from_secs(5);

/// From a viewer: send me the manifest. Has nothing in it.
pub const ASK_TOPIC: &str = "slyng.stream.ask";
/// From a viewer: the subtitles they want, or none.
pub const WANT_TOPIC: &str = "slyng.stream.want";
/// From a viewer: a button they pressed on the picture.
pub const CONTROL_TOPIC: &str = "slyng.stream.control";

/// Something someone sent, already decrypted but still encoded.
#[derive(Clone, Debug)]
pub struct MediaFrame {
    pub did: String,
    /// `microphone`, `camera`, `screen`, `screen-audio` or `unknown`.
    pub source: &'static str,
    /// One Opus packet, or one VP8 frame.
    pub data: Vec<u8>,
    /// In milliseconds. Only the difference between two of one track means anything.
    pub time: f64,
    pub keyframe: bool,
}

#[derive(Clone, Debug)]
pub enum CallEvent {
    /// Someone came, went, or can now be heard.
    Members(Vec<Member>),
    /// The digits everyone in the call should be seeing.
    Code(Vec<String>),
    Audio(MediaFrame),
    Video(MediaFrame),
    /// The connection broke. Nothing gets through until `Reconnected`.
    Reconnecting(String),
    Reconnected,
    /// We are out of the call for good, by our own choice or not.
    Closed(String),
}

/// What players want to know about a call they are in.
#[derive(Clone, Debug)]
pub(crate) enum Note {
    Reconnecting,
    Reconnected,
    Closed,
    /// Something about a stream of ours. None if it has nothing in it.
    Viewer {
        from: String,
        topic: &'static str,
        message: Option<Value>,
    },
    Left(String),
}

pub type OnEvent = Arc<dyn Fn(CallEvent) + Send + Sync>;
pub(crate) type OnNote = Arc<dyn Fn(Note) + Send + Sync>;
/// Given our public key and the hash of our ML-KEM key.
pub type AskAccess = Arc<
    dyn Fn(String, String) -> Pin<Box<dyn Future<Output = Result<Access, Refusal>> + Send>>
        + Send
        + Sync,
>;

pub struct JoinOptions {
    /// What you know it by. Whatever you like.
    pub key: u64,
    pub channel_id: String,
    pub access: AskAccess,
    pub on_event: OnEvent,
    pub listen: Listen,
    pub travel: Travel,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum State {
    Connected,
    Reconnecting,
    Closed,
}

struct Known {
    state: State,
    did: String,
    members: Vec<Member>,
    code: Vec<String>,
    undecryptable: u64,
    stats: Stats,
}

/// What the handles and the task both need. The task must not get at a handle
/// through this, or it would never notice that the last one is gone.
struct Shared {
    key: u64,
    channel_id: String,
    known: Mutex<Known>,
    on_event: OnEvent,
    notes: Mutex<Vec<(u64, OnNote)>>,
    slot: Mutex<Slot>,
    counter: AtomicU64,
}

struct Handle {
    shared: Arc<Shared>,
    commands: mpsc::UnboundedSender<Command>,
    frames: mpsc::Sender<Leaving>,
}

/// A frame on its way out.
struct Leaving {
    id: u64,
    frame: Arc<Frame>,
    /// Some before this one didn't even get here.
    after_gap: bool,
}

enum Command {
    Publish(Outgoing, oneshot::Sender<Result<(), String>>),
    Unpublish(u64, oneshot::Sender<()>),
    Tell(Option<String>, &'static str, Value),
    Listen(Listen),
    BreakOff(bool),
    Leave(String, Option<oneshot::Sender<()>>),
}

type OnWatched = Box<dyn Fn(bool) + Send>;
type OnKeyframeNeeded = Box<dyn Fn() + Send>;

/// What to call when something happens to a track of ours.
#[derive(Default)]
pub struct TrackEvents {
    /// Whether anyone in the call is watching. If not, there is no need to send.
    pub on_watched: Option<OnWatched>,
    /// Someone can't show anything until the next keyframe.
    pub on_keyframe_needed: Option<OnKeyframeNeeded>,
}

struct Outgoing {
    track: Track,
    events: TrackEvents,
    /// Something is missing, so only a keyframe can go on.
    broken: bool,
}

pub struct TrackOptions {
    pub name: String,
    pub codec: Codec,
    pub width: u32,
    pub height: u32,
    /// Bits per second, as a hint for the server.
    pub bitrate: u32,
}

/// A handle. The call itself runs in the background until `leave`, or until every
/// handle is gone. Outputs have one, and so does whatever plays in it.
#[derive(Clone)]
pub struct Call(Arc<Handle>);

/// Knows a call without keeping the bot in it.
pub(crate) struct WeakCall(Weak<Handle>);

impl WeakCall {
    pub(crate) fn upgrade(&self) -> Option<Call> {
        self.0.upgrade().map(Call)
    }
}

impl PartialEq for Call {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

/// Sends encoded frames into one call.
pub struct Output {
    call: Call,
    id: u64,
    codec: Codec,
    /// The last frame had no room. Goes along with the next that has, as those
    /// before the gap are still on their way.
    gap: AtomicBool,
}

impl Output {
    /// Leaves some out rather than pile them up. What follows needs a keyframe.
    pub fn write(&self, frame: &Arc<Frame>) {
        if frame.codec != self.codec {
            return;
        }
        let leaving = Leaving {
            id: self.id,
            frame: frame.clone(),
            after_gap: self.gap.load(Ordering::Relaxed),
        };
        let sent = self.call.0.frames.try_send(leaving);
        self.gap.store(sent.is_err(), Ordering::Relaxed);
    }

    pub fn codec(&self) -> Codec {
        self.codec
    }

    /// Nothing goes out from here on. Wait for what comes back to know that the
    /// server has taken it down.
    pub fn close(&self) -> impl Future<Output = ()> + Send + 'static {
        let (done, wait) = oneshot::channel();
        let _ = self.call.0.commands.send(Command::Unpublish(self.id, done));
        async move {
            // Gone without an answer: the call is over, and the track with it.
            let _ = wait.await;
        }
    }
}

impl Call {
    /// Has to run within tokio. Fails if the first attempt does.
    pub async fn join(options: JoinOptions) -> Result<Self, Refusal> {
        let pair = Arc::new(KeyPair::new().map_err(|_| Refusal {
            code: None,
            message: "Could not make keys".into(),
        })?);
        let (commands, receiver) = mpsc::unbounded_channel();
        let (frames, outgoing) = mpsc::channel(MAX_LEAVING);
        let shared = Arc::new(Shared {
            key: options.key,
            channel_id: options.channel_id,
            known: Mutex::new(Known {
                state: State::Reconnecting,
                did: String::new(),
                members: Vec::new(),
                code: Vec::new(),
                undecryptable: 0,
                stats: Stats::default(),
            }),
            on_event: options.on_event,
            notes: Mutex::new(Vec::new()),
            slot: Mutex::default(),
            counter: AtomicU64::new(0),
        });
        let (ask, keys) = (options.access, pair.clone());
        let access: GetAccess =
            Arc::new(move || ask(keys.public_key.clone(), keys.pq_key_hash.clone()));
        let (livekit, did) =
            LiveKit::connect(access.clone(), options.listen, options.travel).await?;
        let mut task = Task {
            shared: shared.clone(),
            pair,
            access,
            listen: options.listen,
            travel: options.travel,
            visit: None,
            is_over: false,
            connecting: None,
            retry: None,
            commands: receiver,
            frames: outgoing,
            outgoing: HashMap::new(),
            settling: HashMap::new(),
            closing: Vec::new(),
            openers: HashMap::new(),
            videos: HashMap::new(),
            sealed: Vec::new(),
        };
        task.enter(livekit, did);
        task.arrive();
        tokio::spawn(task.run());
        Ok(Self(Arc::new(Handle {
            shared,
            commands,
            frames,
        })))
    }

    pub(crate) fn downgrade(&self) -> WeakCall {
        WeakCall(Arc::downgrade(&self.0))
    }

    pub fn key(&self) -> u64 {
        self.0.shared.key
    }
    pub fn channel_id(&self) -> &str {
        &self.0.shared.channel_id
    }
    /// Who we are in the call.
    pub fn did(&self) -> String {
        self.0.shared.known.lock().unwrap().did.clone()
    }
    /// False while getting back in after losing the connection, and at the end.
    pub fn is_connected(&self) -> bool {
        self.0.shared.known.lock().unwrap().state == State::Connected
    }
    /// We are out of it for good.
    pub fn is_closed(&self) -> bool {
        self.0.shared.known.lock().unwrap().state == State::Closed
    }
    /// Everyone else in the call.
    pub fn members(&self) -> Vec<Member> {
        self.0.shared.known.lock().unwrap().members.clone()
    }
    /// Empty until someone else is here.
    pub fn code(&self) -> Vec<String> {
        self.0.shared.known.lock().unwrap().code.clone()
    }
    /// Frames that arrived but that we had no key for.
    pub fn undecryptable(&self) -> u64 {
        self.0.shared.known.lock().unwrap().undecryptable
    }
    pub fn stats(&self) -> Stats {
        self.0.shared.known.lock().unwrap().stats.clone()
    }

    /// What to get from others. Nothing else is asked for, and costs them nothing.
    pub fn listen(&self, listen: Listen) {
        let _ = self.0.commands.send(Command::Listen(listen));
    }

    /// Loses the line to the server, or the whole connection, for tests.
    pub fn break_off(&self, all: bool) {
        let _ = self.0.commands.send(Command::BreakOff(all));
    }

    /// `reason` is only for your own listeners.
    pub fn leave(&self, reason: &str) {
        self.0.shared.end(reason);
        let _ = self.0.commands.send(Command::Leave(reason.into(), None));
    }

    /// The same, and waits until the server has read it. It knows us by our name,
    /// so it could take a goodbye after joining again for one from the new visit.
    pub async fn leave_and_wait(&self, reason: &str) {
        self.0.shared.end(reason);
        let (done, wait) = oneshot::channel();
        let command = Command::Leave(reason.into(), Some(done));
        if self.0.commands.send(command).is_ok() {
            let _ = wait.await;
        }
    }

    /// Sends a track from now on, also after coming back. Done once the server
    /// has it, or right away if we may not send it or are getting back in.
    pub async fn publish(
        &self,
        options: TrackOptions,
        events: TrackEvents,
    ) -> Result<Output, String> {
        let id = self.0.shared.counter.fetch_add(1, Ordering::Relaxed);
        let codec = options.codec;
        let track = Track {
            id,
            name: options.name,
            codec,
            width: options.width,
            height: options.height,
            bitrate: options.bitrate,
        };
        let outgoing = Outgoing {
            track,
            events,
            broken: false,
        };
        let gone = || "Not in the call anymore".to_string();
        let (done, wait) = oneshot::channel();
        let command = Command::Publish(outgoing, done);
        self.0.commands.send(command).map_err(|_| gone())?;
        wait.await.map_err(|_| gone())??;
        Ok(Output {
            call: self.clone(),
            id,
            codec,
            gap: AtomicBool::new(false),
        })
    }

    /// Something about a stream of ours, to one viewer or all of them. In order.
    pub(crate) fn tell(&self, to: Option<&str>, topic: &'static str, message: Value) {
        let to = to.map(String::from);
        let _ = self.0.commands.send(Command::Tell(to, topic, message));
    }

    pub(crate) fn on_note(&self, run: OnNote) -> u64 {
        let id = self.0.shared.counter.fetch_add(1, Ordering::Relaxed);
        self.0.shared.notes.lock().unwrap().push((id, run));
        id
    }

    pub(crate) fn slot_lock(&self) -> &Mutex<Slot> {
        &self.0.shared.slot
    }

    pub(crate) fn off_note(&self, id: u64) {
        self.0
            .shared
            .notes
            .lock()
            .unwrap()
            .retain(|(own, _)| *own != id);
    }
}

impl Shared {
    fn emit(&self, event: CallEvent) {
        if self.known.lock().unwrap().state != State::Closed {
            (self.on_event)(event);
        }
    }

    /// For everyone who asks. Saying goodbye to the server may come after that.
    fn end(&self, reason: &str) {
        {
            let mut known = self.known.lock().unwrap();
            if known.state == State::Closed {
                return;
            }
            known.state = State::Closed;
            known.members.clear();
            known.code.clear();
        }
        self.note(&Note::Closed);
        (self.on_event)(CallEvent::Closed(reason.into()));
    }

    /// Without holding on to the list, as they may change it.
    fn note(&self, note: &Note) {
        let all: Vec<_> = self
            .notes
            .lock()
            .unwrap()
            .iter()
            .map(|(_, run)| run.clone())
            .collect();
        for run in all {
            run(note.clone());
        }
    }
}

/// What belongs to one connection.
struct Visit {
    livekit: LiveKit,
    exchange: Exchange,
    stream_box: StreamBox,
    sealer: Option<Sealer>,
    did: String,
}

struct Retry {
    reason: String,
    since: Instant,
    attempt: usize,
    /// None while trying.
    at: Option<Instant>,
}

struct Video {
    did: String,
    frames: Assembler,
    broken: bool,
}

type Connecting = JoinHandle<Result<(LiveKit, String), Refusal>>;

struct Task {
    shared: Arc<Shared>,
    /// The same each time, so the code to compare stays the same.
    pair: Arc<KeyPair>,
    access: GetAccess,
    listen: Listen,
    travel: Travel,
    visit: Option<Visit>,
    is_over: bool,
    connecting: Option<Connecting>,
    /// Set while getting back in.
    retry: Option<Retry>,
    commands: mpsc::UnboundedReceiver<Command>,
    frames: mpsc::Receiver<Leaving>,
    outgoing: HashMap<u64, Outgoing>,
    /// Who waits for the server to take a track, if anyone does.
    settling: HashMap<u64, Option<oneshot::Sender<Result<(), String>>>>,
    /// Who waits for it to take one down.
    closing: Vec<oneshot::Sender<()>>,
    openers: HashMap<String, Opener>,
    videos: HashMap<String, Video>,
    sealed: Vec<u8>,
}

#[allow(clippy::large_enum_variant)]
enum Next {
    Woken(Woken),
    Keys,
    Frame(Leaving),
    Command(Option<Command>),
    Connected(Result<(LiveKit, String), Refusal>),
    Try,
}

async fn finished<T>(work: Option<JoinHandle<T>>) -> Option<Result<T, tokio::task::JoinError>> {
    Some(work?.await)
}

/// Between three quarters and five quarters, so that not everyone comes back at once.
fn about(ms: u64) -> Duration {
    let mut random = [0; 1];
    let _ = aws_lc_rs::rand::fill(&mut random);
    Duration::from_millis(ms).mul_f64(0.75 + f64::from(random[0]) / 512.0)
}

impl Task {
    async fn run(mut self) {
        loop {
            self.settle();
            if self.is_over {
                return;
            }
            let next = self.next().await;
            match next {
                Next::Woken(woken) => {
                    if let Some(visit) = &mut self.visit {
                        visit.livekit.handle(woken);
                    }
                }
                Next::Keys => {
                    if let Some(visit) = &mut self.visit {
                        visit.exchange.tick(Instant::now());
                    }
                }
                Next::Frame(leaving) => self.send(&leaving),
                Next::Command(Some(command)) => self.obey(command),
                // Every handle is gone, and nobody could ever leave.
                Next::Command(None) => self.leave("left", None),
                Next::Connected(Ok((livekit, did))) => {
                    self.connecting = None;
                    self.enter(livekit, did);
                }
                Next::Connected(Err(refusal)) => {
                    self.connecting = None;
                    self.failed(&refusal.message, refusal.is_final());
                }
                Next::Try => self.connect(),
            }
        }
    }

    async fn next(&mut self) -> Next {
        let try_at = self.retry.as_ref().and_then(|retry| retry.at);
        let keys_at = self.visit.as_ref().map(|visit| visit.exchange.wake());
        let at = |at: Option<Instant>| async move {
            match at {
                Some(at) => tokio::time::sleep_until(at.into()).await,
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            woken = async {
                match &mut self.visit {
                    Some(visit) => visit.livekit.wait().await,
                    None => std::future::pending().await,
                }
            } => Next::Woken(woken),
            Some(leaving) = self.frames.recv() => Next::Frame(leaving),
            command = self.commands.recv() => Next::Command(command),
            connected = async {
                match &mut self.connecting {
                    Some(connecting) => connecting.await,
                    None => std::future::pending().await,
                }
            } => Next::Connected(connected.unwrap_or_else(|error| {
                Err(Refusal { code: None, message: error.to_string() })
            })),
            () = at(keys_at) => Next::Keys,
            () = at(try_at) => Next::Try,
        }
    }

    fn known(&self, change: impl FnOnce(&mut Known)) {
        change(&mut self.shared.known.lock().unwrap());
    }

    // ── Getting in and back ──────────────────────────────────────────────────

    fn enter(&mut self, livekit: LiveKit, did: String) {
        let now = Instant::now();
        let call = &self.shared.channel_id;
        let mut exchange = Exchange::new(call, &did, self.pair.clone(), now);
        let people = livekit.participants().iter();
        exchange.connected(people.map(|p| (&p.identity[..], &p.sid[..], &p.metadata[..])));
        let mut visit = Visit {
            stream_box: StreamBox::new(call, &did),
            exchange,
            livekit,
            sealer: None,
            did: did.clone(),
        };
        visit.livekit.listen(self.listen);
        for (id, out) in &self.outgoing {
            self.settling.entry(*id).or_insert(None);
            visit.livekit.publish(out.track.clone());
        }
        self.known(|known| known.did = did);
        self.visit = Some(visit);
        self.settle();
    }

    /// Does what follows from everything that happened.
    fn settle(&mut self) {
        while let Some(visit) = &mut self.visit {
            if let Some(act) = visit.exchange.next() {
                self.act(act);
            } else if let Some(heard) = visit.livekit.next() {
                self.hear(heard);
            } else {
                let stats = visit.livekit.stats.clone();
                let is_quiet = visit.livekit.is_quiet();
                self.known(|known| known.stats = stats);
                if is_quiet {
                    for done in self.closing.drain(..) {
                        let _ = done.send(());
                    }
                }
                break;
            }
        }
        if self.visit.is_some() && self.retry.is_some() && self.settling.is_empty() {
            self.retry = None;
            self.arrive();
            self.shared.note(&Note::Reconnected);
            self.shared.emit(CallEvent::Reconnected);
        }
    }

    fn arrive(&mut self) {
        self.known(|known| {
            if known.state == State::Reconnecting {
                known.state = State::Connected;
            }
        });
    }

    fn act(&mut self, act: Act) {
        let Some(visit) = &mut self.visit else { return };
        match act {
            Act::Send { to, topic, data } => visit.livekit.tell(Some(&to), topic, data),
            Act::OwnKey(key) => {
                visit.stream_box.set_key(&visit.did, &key);
                match &mut visit.sealer {
                    Some(sealer) => sealer.set_key(&key),
                    None => visit.sealer = Some(Sealer::new(&key)),
                }
            }
            Act::TheirKey(did, key) => {
                visit.stream_box.set_key(&did, &key);
                self.openers.entry(did).or_default().set_key(&key);
            }
            Act::Members(members) => {
                self.known(|known| {
                    if known.state != State::Closed {
                        known.members.clone_from(&members);
                    }
                });
                self.shared.emit(CallEvent::Members(members));
            }
            Act::Code(code) => {
                self.known(|known| known.code.clone_from(&code));
                self.shared.emit(CallEvent::Code(code));
            }
        }
    }

    fn hear(&mut self, heard: Heard) {
        let Some(visit) = &mut self.visit else { return };
        let now = Instant::now();
        match heard {
            Heard::Joined(person) => {
                visit
                    .exchange
                    .joined(&person.identity, &person.sid, &person.metadata, now);
            }
            Heard::Left(person) => {
                visit.exchange.left(&person.identity, &person.sid, now);
                self.videos.retain(|_, video| video.did != person.identity);
                self.shared.note(&Note::Left(person.identity));
            }
            Heard::Data {
                from,
                topic,
                payload,
            } => {
                visit.exchange.receive(&from, &topic, &payload);
                let topic = match &topic[..] {
                    ASK_TOPIC => ASK_TOPIC,
                    WANT_TOPIC => WANT_TOPIC,
                    CONTROL_TOPIC => CONTROL_TOPIC,
                    _ => return,
                };
                let message = if topic == ASK_TOPIC {
                    None
                } else {
                    match visit.stream_box.open(&from, topic, &payload) {
                        Some(message) => Some(message),
                        None => return visit.exchange.missed(&from),
                    }
                };
                let note = Note::Viewer {
                    from,
                    topic,
                    message,
                };
                self.shared.note(&note);
            }
            Heard::Media(remote, packet) => self.receive(&remote, &packet),
            Heard::Reachable => visit.exchange.reconnected(),
            Heard::Settled(id) => {
                if let Some(Some(done)) = self.settling.remove(&id) {
                    let _ = done.send(Ok(()));
                }
            }
            Heard::Watched(id, is_watched) => {
                let out = self.outgoing.get(&id);
                if let Some(run) = out.and_then(|out| out.events.on_watched.as_ref()) {
                    run(is_watched);
                }
            }
            Heard::KeyframeNeeded(id) => {
                let out = self.outgoing.get(&id);
                if let Some(run) = out.and_then(|out| out.events.on_keyframe_needed.as_ref()) {
                    run();
                }
            }
            Heard::Closed { reason, is_final } => {
                self.visit = None;
                self.videos.clear();
                self.failed(&reason, is_final);
            }
        }
    }

    /// There is no connection, or not anymore.
    fn failed(&mut self, reason: &str, is_final: bool) {
        // Those go out once we are back, if that ever happens.
        for (_, done) in self.settling.drain().filter(|_| !is_final) {
            let _ = done.map(|done| done.send(Ok(())));
        }
        self.closing.clear();
        let Some(retry) = &mut self.retry else {
            if is_final {
                return self.end(reason);
            }
            self.retry = Some(Retry {
                reason: reason.into(),
                since: Instant::now(),
                attempt: 0,
                at: Some(Instant::now()),
            });
            self.known(|known| {
                if known.state == State::Connected {
                    known.state = State::Reconnecting;
                }
            });
            self.shared.note(&Note::Reconnecting);
            return self.shared.emit(CallEvent::Reconnecting(reason.into()));
        };
        if is_final || retry.since.elapsed() > GIVE_UP {
            let reason = format!("{}, and there was no way back: {reason}", retry.reason);
            return self.end(&reason);
        }
        retry.attempt += 1;
        let wait = RETRY[retry.attempt.min(RETRY.len() - 1)];
        retry.at = Some(Instant::now() + about(wait));
    }

    fn connect(&mut self) {
        if let Some(retry) = &mut self.retry {
            retry.at = None;
        }
        let connecting = LiveKit::connect(self.access.clone(), self.listen, self.travel);
        self.connecting = Some(tokio::spawn(connecting));
    }

    fn leave(&mut self, reason: &str, done: Option<oneshot::Sender<()>>) {
        let visit = self.visit.take();
        let goodbye = visit.and_then(|mut visit| visit.livekit.close(reason, true));
        let (connecting, why) = (self.connecting.take(), reason.to_string());
        let leaving = tokio::spawn(async move {
            if let Some(goodbye) = goodbye {
                let _ = goodbye.await;
            }
            // The server may have let us in already, and would go on showing us.
            if let Some(Ok(Ok((mut livekit, _)))) = finished(connecting).await {
                if let Some(goodbye) = livekit.close(&why, true) {
                    let _ = goodbye.await;
                }
            }
        });
        tokio::spawn(async move {
            // It goes on after that, just nobody waits for it.
            let _ = tokio::time::timeout(LEAVE_WITHIN, leaving).await;
            let _ = done.map(|done| done.send(()));
        });
        self.end(reason);
    }

    fn end(&mut self, reason: &str) {
        self.visit = None;
        self.is_over = true;
        self.shared.end(reason);
    }

    // ── What we send ─────────────────────────────────────────────────────────

    fn obey(&mut self, command: Command) {
        match command {
            Command::Publish(out, done) => {
                let id = out.track.id;
                if let Some(visit) = &mut self.visit {
                    self.settling.insert(id, Some(done));
                    visit.livekit.publish(out.track.clone());
                } else {
                    let _ = done.send(Ok(()));
                }
                self.outgoing.insert(id, out);
            }
            Command::Unpublish(id, done) => {
                self.outgoing.remove(&id);
                self.settling.remove(&id);
                if let Some(visit) = &mut self.visit {
                    visit.livekit.unpublish(id);
                    self.closing.push(done);
                }
            }
            Command::Tell(to, topic, message) => {
                let Some(visit) = &mut self.visit else { return };
                // Whoever misses the manifest asks for it.
                if let Ok(sealed) = visit.stream_box.seal(topic, &message) {
                    visit.livekit.tell(to.as_deref(), topic, sealed);
                }
            }
            Command::Listen(listen) => {
                self.listen = listen;
                if let Some(visit) = &mut self.visit {
                    visit.livekit.listen(listen);
                }
            }
            Command::BreakOff(all) => {
                if let Some(visit) = &mut self.visit {
                    visit.livekit.break_off(all);
                }
            }
            Command::Leave(reason, done) => self.leave(&reason, done),
        }
    }

    fn send(&mut self, leaving: &Leaving) {
        let Leaving {
            id,
            frame,
            after_gap,
        } = leaving;
        let Some(out) = self.outgoing.get_mut(id) else {
            return;
        };
        let is_broken = out.broken || *after_gap;
        let sent = self.visit.as_mut().is_some_and(|visit| {
            let sent = match &mut visit.sealer {
                _ if is_broken && frame.codec.is_video() && !frame.keyframe => false,
                Some(sealer) if visit.livekit.is_ready(*id) => {
                    sealer.seal(frame, &mut self.sealed);
                    visit.livekit.write(*id, frame, &self.sealed)
                }
                _ => false,
            };
            visit.livekit.stats.skipped += u64::from(!sent);
            sent
        });
        out.broken = !sent && frame.codec.is_video();
    }

    // ── What we get ──────────────────────────────────────────────────────────

    fn missed(&mut self, did: &str) {
        self.known(|known| known.undecryptable += 1);
        if let Some(visit) = &mut self.visit {
            visit.exchange.missed(did);
        }
    }

    fn open(&self, did: &str, clear: usize, sealed: &[u8]) -> Option<Vec<u8>> {
        self.openers.get(did)?.open(clear, sealed)
    }

    fn receive(&mut self, remote: &Remote, packet: &RtpPacket) {
        let did = &remote.did;
        let source = match remote.source {
            TrackSource::Microphone => "microphone",
            TrackSource::Camera => "camera",
            TrackSource::ScreenShare => "screen",
            TrackSource::ScreenShareAudio => "screen-audio",
            TrackSource::Unknown => "unknown",
        };
        let frame = |data, time, keyframe| MediaFrame {
            did: did.clone(),
            source,
            data,
            time,
            keyframe,
        };
        let time = packet.header.timestamp;
        if !remote.is_video {
            // Called a picture to get past a moderator's mute.
            if matches!(
                remote.source,
                TrackSource::Camera | TrackSource::ScreenShare
            ) {
                return;
            }
            match self.open(did, 1, &packet.payload) {
                Some(data) => {
                    let frame = frame(data, f64::from(time) / 48.0, false);
                    self.shared.emit(CallEvent::Audio(frame));
                }
                None => self.missed(did),
            }
            return;
        }
        let video = self.videos.entry(remote.sid.clone());
        let video = video.or_insert_with(|| Video {
            did: did.clone(),
            frames: Assembler::default(),
            broken: false,
        });
        let header = &packet.header;
        let (whole, mut is_lost) =
            video
                .frames
                .push(header.sequence_number, time, header.marker, &packet.payload);
        for sealed in whole {
            let keyframe = sealed.data.first().is_some_and(|byte| byte & 1 == 0);
            let data = self.open(did, vp8_clear(keyframe), &sealed.data);
            let Some(video) = self.videos.get_mut(&remote.sid) else {
                return;
            };
            let Some(data) = data else {
                video.broken = true;
                self.missed(did);
                continue;
            };
            // Every frame builds on the one before, back to a keyframe.
            if video.broken && !keyframe {
                is_lost = true;
                continue;
            }
            video.broken = false;
            let frame = frame(data, f64::from(sealed.time) / 90.0, keyframe);
            self.shared.emit(CallEvent::Video(frame));
        }
        if let (true, Some(visit)) = (is_lost, &mut self.visit) {
            visit.livekit.ask_for_keyframe(&remote.sid);
        }
    }
}

/// A call that isn't connected to anything, and keeps what would have gone out.
#[cfg(test)]
pub(crate) mod fake {
    use super::*;

    #[derive(Default)]
    pub struct Seen {
        /// Every track there ever was, and what it sent.
        pub tracks: Vec<FakeTrack>,
        pub told: Vec<(Option<String>, &'static str, Value)>,
    }

    pub struct FakeTrack {
        id: u64,
        pub name: String,
        pub codec: Codec,
        pub size: (u32, u32),
        pub is_open: bool,
        /// With the time each came at.
        pub frames: Vec<(Arc<Frame>, Instant)>,
        on_watched: Option<OnWatched>,
    }

    pub struct FakeCall {
        pub call: Call,
        pub seen: Arc<Mutex<Seen>>,
    }

    impl FakeCall {
        pub fn new() -> Self {
            let (commands, mut receiver) = mpsc::unbounded_channel();
            let (frames, mut outgoing) = mpsc::channel(MAX_LEAVING);
            let shared = Arc::new(Shared {
                key: 0,
                channel_id: "channel".into(),
                known: Mutex::new(Known {
                    state: State::Connected,
                    did: "did:bot".into(),
                    members: Vec::new(),
                    code: Vec::new(),
                    undecryptable: 0,
                    stats: Stats::default(),
                }),
                on_event: Arc::new(|_| {}),
                notes: Mutex::new(Vec::new()),
                slot: Mutex::default(),
                counter: AtomicU64::new(0),
            });
            let call = Call(Arc::new(Handle {
                shared,
                commands,
                frames,
            }));
            let seen = Arc::new(Mutex::new(Seen::default()));
            let (all, later) = (seen.clone(), seen.clone());
            crate::runtime().spawn(async move {
                while let Some(command) = receiver.recv().await {
                    let mut seen = all.lock().unwrap();
                    match command {
                        Command::Publish(Outgoing { track, events, .. }, done) => {
                            seen.tracks.push(FakeTrack {
                                id: track.id,
                                name: track.name,
                                codec: track.codec,
                                size: (track.width, track.height),
                                is_open: true,
                                frames: Vec::new(),
                                on_watched: events.on_watched,
                            });
                            let _ = done.send(Ok(()));
                        }
                        Command::Unpublish(id, done) => {
                            for track in seen.tracks.iter_mut().filter(|own| own.id == id) {
                                track.is_open = false;
                            }
                            let _ = done.send(());
                        }
                        Command::Tell(to, topic, message) => seen.told.push((to, topic, message)),
                        Command::Listen(_) | Command::BreakOff(_) | Command::Leave(..) => {}
                    }
                }
            });
            crate::runtime().spawn(async move {
                while let Some(Leaving { id, frame, .. }) = outgoing.recv().await {
                    let mut seen = later.lock().unwrap();
                    for track in seen.tracks.iter_mut().filter(|own| own.id == id) {
                        track.frames.push((frame.clone(), Instant::now()));
                    }
                }
            });
            Self { call, seen }
        }

        pub fn set_state(&self, is_connected: bool, note: Note) {
            self.call.0.shared.known.lock().unwrap().state = match note {
                Note::Closed => State::Closed,
                _ if is_connected => State::Connected,
                _ => State::Reconnecting,
            };
            self.call.0.shared.note(&note);
        }

        pub fn say(&self, from: &str, topic: &'static str, message: Value) {
            self.call.0.shared.note(&Note::Viewer {
                from: from.into(),
                topic,
                message: Some(message),
            });
        }

        /// The server says whether someone watches the picture with this number.
        pub fn watch(&self, picture: usize, watched: bool) {
            let run = {
                let mut seen = self.seen.lock().unwrap();
                let mut all = seen.tracks.iter_mut().filter(|own| own.codec.is_video());
                all.nth(picture).unwrap().on_watched.take().unwrap()
            };
            run(watched);
            let mut seen = self.seen.lock().unwrap();
            let mut all = seen.tracks.iter_mut().filter(|own| own.codec.is_video());
            all.nth(picture).unwrap().on_watched = Some(run);
        }
    }
}
