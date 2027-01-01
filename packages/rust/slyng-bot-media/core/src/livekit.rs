//! The part of a LiveKit client a bot needs. There are two connections: one we
//! send on, where we make the offers, and one we receive on, where the server
//! does. The same as `livekit.ts` of `@slyng/bot`.

use std::collections::{HashMap, HashSet, VecDeque};
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::prelude::{Engine, BASE64_URL_SAFE_NO_PAD as BASE64};
use futures_util::{SinkExt, StreamExt};
use livekit_protocol as proto;
use prost::Message as _;
use proto::{signal_request::Message as Ask, signal_response::Message as Tell};
use str0m::bwe::{Bitrate, BweKind};
use str0m::change::{SdpAnswer, SdpOffer, SdpPendingOffer};
use str0m::channel::{ChannelConfig, ChannelId, Reliability};
use str0m::format::Codec as Format;
use str0m::media::{Direction, KeyframeRequestKind, MediaKind, Mid, Pt};
use str0m::rtp::{RtpPacket, RtpWrite, Ssrc};
use str0m::Event;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tokio_tungstenite::Connector;

use crate::frame::{Codec, Frame, Packetizer};
use crate::peer::{Arrived, Peer, Travel};
use crate::relay;
use crate::stats::Stats;

const PROTOCOL: u32 = 15;
const ANSWER_WITHIN: Duration = Duration::from_secs(15);
const KEYFRAME_EVERY: Duration = Duration::from_secs(1);
/// How long a connection for media may be silent before we make a new one. We
/// ask whether the server is there every two seconds.
const LOST_AFTER: Duration = Duration::from_secs(8);
/// The server keeps our place for about this long. The media goes on meanwhile.
const RESUME_FOR: Duration = Duration::from_secs(15);
const RESUME_EVERY: Duration = Duration::from_secs(1);
/// When the server removes someone, the connection goes first and the reason follows.
const REASON_WAIT: Duration = Duration::from_millis(500);
/// A token that lasts no longer than this is as good as expired.
const SPARE: Duration = Duration::from_secs(5);
/// For the server to hear that we leave, at most.
const GOODBYE: Duration = Duration::from_secs(2);
/// Messages waiting for the channel. More are left out.
const MAX_UNTOLD: usize = 500;

/// Why someone didn't get into a call.
#[derive(Clone, Debug)]
pub struct Refusal {
    /// What the API answered, such as `forbidden`, if that was the reason.
    pub code: Option<String>,
    pub message: String,
}

impl Refusal {
    fn new(message: impl Into<String>) -> Self {
        Self {
            code: None,
            message: message.into(),
        }
    }

    /// Trying again won't change it.
    pub fn is_final(&self) -> bool {
        matches!(
            self.code.as_deref(),
            Some(
                "bad_token"
                    | "destroyed"
                    | "forbidden"
                    | "invalid"
                    | "not_found"
                    | "not_ready"
                    | "no_bot_api"
            )
        )
    }
}

#[derive(Clone, Debug)]
pub struct Access {
    pub url: String,
    pub token: String,
}

/// Gets a way into the call from the API. Asked again whenever the connection
/// has to be made anew.
pub type GetAccess =
    Arc<dyn Fn() -> Pin<Box<dyn Future<Output = Result<Access, Refusal>> + Send>> + Send + Sync>;

/// A track of ours, which outlives the connection it goes over.
#[derive(Clone, Debug)]
pub struct Track {
    pub id: u64,
    pub name: String,
    pub codec: Codec,
    /// For pictures, as are the next two.
    pub width: u32,
    pub height: u32,
    pub bitrate: u32,
}

impl Track {
    fn source(&self) -> proto::TrackSource {
        if self.codec.is_video() {
            proto::TrackSource::ScreenShare
        } else {
            proto::TrackSource::ScreenShareAudio
        }
    }
}

/// A track of someone else.
#[derive(Clone, Debug)]
pub struct Remote {
    pub did: String,
    pub sid: String,
    pub source: proto::TrackSource,
    pub is_video: bool,
}

pub enum Heard {
    Joined(proto::ParticipantInfo),
    Left(proto::ParticipantInfo),
    Data {
        from: String,
        topic: String,
        payload: Vec<u8>,
    },
    Media(Remote, RtpPacket),
    /// What was sent to us before this may be gone.
    Reachable,
    /// The server took this track of ours, or it has to wait until we may send.
    Settled(u64),
    /// Whether anyone is watching this picture of ours.
    Watched(u64, bool),
    KeyframeNeeded(u64),
    /// This connection is done for. `is_final` when joining again won't be allowed.
    Closed {
        reason: String,
        is_final: bool,
    },
}

fn reason_of(reason: proto::DisconnectReason) -> &'static str {
    use proto::DisconnectReason::*;
    match reason {
        ParticipantRemoved => "removed from the call",
        DuplicateIdentity => "joined from somewhere else",
        RoomDeleted => "the call was ended",
        ServerShutdown => "the call server is restarting",
        _ => "the server ended the call",
    }
}

/// What a token says about its owner, unchecked.
fn claims_of(token: &str) -> Option<serde_json::Value> {
    serde_json::from_slice(&BASE64.decode(token.split('.').nth(1)?).ok()?).ok()
}

pub fn owner_of(token: &str) -> Option<String> {
    Some(claims_of(token)?["sub"].as_str()?.into())
}

/// The connection for everything but media. A task of its own does the sending,
/// so that a slow server doesn't hold up the sound.
struct Socket {
    out: mpsc::UnboundedSender<WsMessage>,
    input: mpsc::UnboundedReceiver<Tell>,
    task: JoinHandle<()>,
}

impl Socket {
    /// Once everything we said before is out.
    async fn end(self) {
        drop((self.out, self.input));
        let _ = tokio::time::timeout(GOODBYE, self.task).await;
    }
}

enum Opened {
    Yes(Socket, Box<Tell>),
    /// The server answered, and the answer was no.
    No,
}

/// Connects, and waits for the first answer. With `sid`, gets back to that visit.
async fn open(base: &str, token: &str, sid: Option<&str>) -> Result<Opened, Refusal> {
    let away = || Refusal::new("Could not join the call: the server is away or refused the token");
    let back = sid.map_or(String::new(), |sid| format!("&reconnect=1&sid={sid}"));
    let url = format!(
        "{base}/rtc?access_token={token}&auto_subscribe=0&sdk=rust&protocol={PROTOCOL}{back}"
    );
    let work = async {
        let tls = Connector::Rustls(relay::tls());
        let connecting =
            tokio_tungstenite::connect_async_tls_with_config(url, None, true, Some(tls));
        let (mut ws, _) = connecting.await.map_err(|_| away())?;
        let (tell, input) = mpsc::unbounded_channel();
        let first = loop {
            let Some(Ok(message)) = ws.next().await else {
                return Err(away());
            };
            match read(message) {
                Some(Tell::Leave(_)) => return Ok(Opened::No),
                Some(first @ (Tell::Join(_) | Tell::Reconnect(_))) => break first,
                Some(other) => drop(tell.send(other)),
                None => {}
            }
        };
        let (out, mut outgoing) = mpsc::unbounded_channel::<WsMessage>();
        let task = tokio::spawn(async move {
            let (mut sink, mut stream) = ws.split();
            let mut is_leaving = false;
            loop {
                tokio::select! {
                    message = outgoing.recv(), if !is_leaving => {
                        let sent = match message {
                            Some(message) => sink.send(message).await,
                            None => {
                                is_leaving = true;
                                sink.close().await
                            }
                        };
                        if sent.is_err() {
                            break;
                        }
                    }
                    message = stream.next() => {
                        let Some(Ok(message)) = message else { break };
                        if let Some(message) = read(message) {
                            // Nobody listens after we left, which is fine.
                            let _ = tell.send(message);
                        }
                    }
                }
            }
        });
        Ok(Opened::Yes(Socket { out, input, task }, Box::new(first)))
    };
    tokio::time::timeout(ANSWER_WITHIN, work)
        .await
        .unwrap_or_else(|_| Err(Refusal::new("Could not join the call: no answer")))
}

fn written(message: Ask) -> WsMessage {
    let message = Some(message);
    WsMessage::Binary(proto::SignalRequest { message }.encode_to_vec().into())
}

fn read(message: WsMessage) -> Option<Tell> {
    let WsMessage::Binary(data) = message else {
        return None;
    };
    proto::SignalResponse::decode(data).ok()?.message
}

/// What became of trying to get back.
enum Back {
    Yes(Socket, Option<String>),
    /// Not to this visit, but joining again may work.
    No,
    Never(String),
}

/// Losing the server doesn't stop the media, which takes another way, so try
/// to pick up where we were before starting over.
async fn get_back(base: String, mut token: String, sid: String, access: GetAccess) -> Back {
    let since = Instant::now();
    let mut renewed = None;
    while let Some(left) = RESUME_FOR.checked_sub(since.elapsed()) {
        let expires = claims_of(&token).and_then(|claims| claims["exp"].as_u64());
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let is_fresh = expires.is_some_and(|at| Duration::from_secs(at) > now + SPARE);
        let tried = match is_fresh {
            true => Ok(()),
            false => match tokio::time::timeout(left, access()).await {
                Ok(new) => new.map(|new| {
                    token.clone_from(&new.token);
                    renewed = Some(new.token);
                }),
                Err(_) => return Back::No,
            },
        };
        let tried = match tried {
            Ok(()) => open(&base, &token, Some(&sid)).await,
            Err(refusal) => Err(refusal),
        };
        match tried {
            Ok(Opened::Yes(socket, first)) if matches!(*first, Tell::Reconnect(_)) => {
                return Back::Yes(socket, renewed)
            }
            Ok(_) => return Back::No,
            Err(refusal) if refusal.is_final() => return Back::Never(refusal.message),
            Err(_) => tokio::time::sleep(RESUME_EVERY).await,
        }
    }
    Back::No
}

/// How far a track of ours is with this connection.
struct Line {
    track: Track,
    cid: String,
    /// What the server calls it, once it took it.
    taken: Option<proto::TrackInfo>,
    mid: Option<Mid>,
    /// Set once it can be sent.
    pt: Option<Pt>,
    ssrc: Option<Ssrc>,
    sequence: u64,
    cutter: Packetizer,
}

/// Something `wait` found, for `handle`.
pub enum Woken {
    Publisher(Option<Arrived>),
    Subscriber(Option<Arrived>),
    Told(Option<Box<Tell>>),
    Back(Back2),
    Timer,
}

/// Keeps what is in it private.
pub struct Back2(Back);

pub struct LiveKit {
    socket: Option<Socket>,
    resuming: Option<JoinHandle<Back>>,
    /// What we wanted to say while the server was away.
    unsent: Vec<Ask>,
    base: String,
    token: String,
    access: GetAccess,
    /// Which visit of ours this is, for getting back to it.
    sid: String,
    publisher: Peer,
    subscriber: Peer,
    /// Our last description of each, for getting back.
    offer: String,
    answer: String,
    pending: Option<SdpPendingOffer>,
    /// Has to be negotiated again after the current round.
    again: bool,
    /// By when the server has to have answered what we asked last.
    answer_by: Option<Instant>,
    removed: Vec<Mid>,
    reliable: Option<ChannelId>,
    reliable_open: bool,
    untold: VecDeque<Vec<u8>>,
    sequence: u32,
    /// Everyone else here, by the `sid` of this visit, in the order they came.
    people: Vec<proto::ParticipantInfo>,
    rights: Option<proto::ParticipantPermission>,
    /// What we want to send, also if we may not right now.
    wanted: Vec<Track>,
    lines: Vec<Line>,
    lines_made: u64,
    /// Pictures of ours that the server says nobody watches.
    unwatched: HashSet<String>,
    /// The tracks of others that we asked for, and which ones we want.
    subscribed: HashSet<String>,
    listen: Listen,
    /// Which track of the server goes where in its description.
    mids: HashMap<Mid, String>,
    keyframe_asked: HashMap<String, Instant>,
    ping_every: Duration,
    ping_timeout: Duration,
    ping_at: Instant,
    told_at: Instant,
    /// A connection for media is gone: when to say so, unless the reason comes.
    lost_at: Option<Instant>,
    joined_at: Instant,
    closed: bool,
    heard: VecDeque<Heard>,
    pub stats: Stats,
}

/// What the program wants to get from others.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Listen {
    pub audio: bool,
    pub video: bool,
}

/// Tracks called something like this belong to a stream.
const STREAM_TRACK: &str = "stream-";

/// Other bots' streams come in many versions, and each that we took would be
/// encoded just for us. The first of each is enough to see and hear them.
fn is_worth_having(name: &str) -> bool {
    !name.starts_with(STREAM_TRACK) || name.ends_with("-v1") || name.ends_with("-a1")
}

fn format_of(codec: Codec) -> Format {
    match codec {
        Codec::Opus => Format::Opus,
        Codec::Vp8 => Format::Vp8,
        Codec::Vp9 => Format::Vp9,
        Codec::H264 => Format::H264,
    }
}

impl LiveKit {
    pub async fn connect(
        access: GetAccess,
        listen: Listen,
        travel: Travel,
    ) -> Result<(Self, String), Refusal> {
        let Access { url, token } = access().await?;
        let did = owner_of(&token)
            .ok_or_else(|| Refusal::new("Could not join the call: this is no token"))?;
        let base = if url.starts_with("http") {
            url.replacen("http", "ws", 1)
        } else {
            url
        };
        let base = base.trim_end_matches('/').to_string();
        let refused = || Refusal::new("Could not join the call: the server refused");
        let (socket, join) = match open(&base, &token, None).await? {
            Opened::Yes(socket, first) => match *first {
                Tell::Join(join) => (socket, join),
                _ => return Err(refused()),
            },
            Opened::No => return Err(refused()),
        };
        let host = base.split("//").nth(1).unwrap_or(&base);
        let host = host.split('/').next().unwrap_or("");
        let is_local = ["localhost", "127.0.0.1", "[::1]"]
            .iter()
            .any(|own| host == *own || host.starts_with(&format!("{own}:")));
        let relays = || {
            let servers = join.ice_servers.iter();
            let of = |server: &proto::IceServer| {
                let urls = server.urls.iter();
                let (name, password) = (server.username.clone(), server.credential.clone());
                urls.filter_map(move |url| relay::Server::parse(url, &name, &password))
                    .collect::<Vec<_>>()
            };
            servers.flat_map(of).collect::<Vec<_>>()
        };
        let now = Instant::now();
        let me = join.participant.clone().unwrap_or_default();
        let seconds =
            |value: i32, usual| Duration::from_secs(if value > 0 { value as u64 } else { usual });
        let mut connection = Self {
            socket: Some(socket),
            resuming: None,
            unsent: Vec::new(),
            publisher: Peer::new(is_local, true, relays(), travel),
            subscriber: Peer::new(is_local, false, relays(), travel),
            base,
            token,
            access,
            sid: me.sid,
            offer: String::new(),
            answer: String::new(),
            pending: None,
            again: false,
            answer_by: None,
            removed: Vec::new(),
            reliable: None,
            reliable_open: false,
            untold: VecDeque::new(),
            sequence: 1,
            people: join.other_participants,
            rights: me.permission,
            wanted: Vec::new(),
            lines: Vec::new(),
            lines_made: 0,
            unwatched: HashSet::new(),
            subscribed: HashSet::new(),
            listen,
            mids: HashMap::new(),
            keyframe_asked: HashMap::new(),
            ping_every: seconds(join.ping_interval, 5),
            ping_timeout: seconds(join.ping_timeout, 15),
            ping_at: now,
            told_at: now,
            lost_at: None,
            joined_at: now,
            closed: false,
            heard: VecDeque::new(),
            stats: Stats::default(),
        };
        connection.subscribe();
        connection.negotiate();
        Ok((connection, did))
    }

    pub fn participants(&self) -> &[proto::ParticipantInfo] {
        &self.people
    }

    /// What happened, once `handle` is through.
    pub fn next(&mut self) -> Option<Heard> {
        self.heard.pop_front()
    }

    fn say(&mut self, message: Ask) {
        match &self.socket {
            Some(socket) => {
                let _ = socket.out.send(written(message));
            }
            None => self.unsent.push(message),
        }
    }

    /// Leaves, or notes that we were made to. The handle is done once the server
    /// has read that we left.
    pub fn close(&mut self, reason: &str, is_final: bool) -> Option<JoinHandle<()>> {
        if self.closed {
            return None;
        }
        self.closed = true;
        self.say(Ask::Leave(proto::LeaveRequest::default()));
        let resuming = self.resuming.take();
        for peer in [&mut self.publisher, &mut self.subscriber] {
            if peer.rtc.close().is_ok() {
                while let Ok(Some(_)) = peer.poll() {}
            }
        }
        let reason = reason.to_string();
        self.heard.push_back(Heard::Closed { reason, is_final });
        if let Some(socket) = self.socket.take() {
            return Some(tokio::spawn(socket.end()));
        }
        let resuming = resuming?;
        if !is_final {
            // Joining again takes the place of this visit.
            resuming.abort();
            return None;
        }
        // The server still has us, so get back there to say it.
        Some(tokio::spawn(async move {
            if let Ok(Back::Yes(socket, _)) = resuming.await {
                let _ = socket.out.send(written(Ask::Leave(Default::default())));
                socket.end().await;
            }
        }))
    }

    fn broken(&mut self, reason: &str) {
        self.close(reason, false);
    }

    /// Waits until there is something for `handle`. Can be given up on.
    pub async fn wait(&mut self) -> Woken {
        let wake = self.wake();
        tokio::select! {
            arrived = self.publisher.arrival() => Woken::Publisher(arrived),
            arrived = self.subscriber.arrival() => Woken::Subscriber(arrived),
            () = tokio::time::sleep_until(wake.into()) => Woken::Timer,
            told = async {
                match &mut self.socket {
                    Some(socket) => socket.input.recv().await,
                    None => std::future::pending().await,
                }
            } => Woken::Told(told.map(Box::new)),
            back = async {
                match &mut self.resuming {
                    Some(resuming) => resuming.await,
                    None => std::future::pending().await,
                }
            } => Woken::Back(Back2(back.unwrap_or(Back::No))),
        }
    }

    fn wake(&self) -> Instant {
        let media = self.publisher.wake().min(self.subscriber.wake());
        let soonest = media.min(self.ping_at);
        // While the server is away it can't be late, and gets new time once it is back.
        let answer_by = self.answer_by.filter(|_| self.socket.is_some());
        [answer_by, self.lost_at]
            .into_iter()
            .flatten()
            .fold(soonest, Instant::min)
    }

    pub fn handle(&mut self, woken: Woken) {
        if self.closed {
            return;
        }
        let done = match woken {
            Woken::Publisher(arrived) => self.publisher.receive(arrived).map_err(|e| e.to_string()),
            Woken::Subscriber(arrived) => {
                self.subscriber.receive(arrived).map_err(|e| e.to_string())
            }
            Woken::Told(Some(message)) => {
                self.told_at = Instant::now();
                self.hear(*message)
            }
            Woken::Told(None) => {
                self.resume();
                Ok(())
            }
            Woken::Back(Back2(back)) => {
                self.back(back);
                Ok(())
            }
            Woken::Timer => self.timers(),
        };
        if let Err(error) = done.and_then(|()| self.drain()) {
            self.broken(&format!("the connection could not be set up ({error})"));
        }
    }

    fn timers(&mut self) -> Result<(), String> {
        let now = Instant::now();
        for peer in [&mut self.publisher, &mut self.subscriber] {
            if peer.wake() <= now {
                peer.tick().map_err(|e| e.to_string())?;
            }
        }
        if self.ping_at <= now {
            self.ping_at = now + self.ping_every;
            if self.socket.is_some() {
                let at = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default();
                self.say(Ask::Ping(at.as_millis() as i64));
                // A dead connection can look open for minutes.
                if now - self.told_at >= self.ping_timeout {
                    self.resume();
                }
            }
        }
        if self.answer_by.is_some_and(|at| at <= now) && self.socket.is_some() {
            self.broken("the server stopped answering");
        }
        // The subscriber only has to be there once the server made an offer.
        let is_lost = |peer: &Peer, since: Option<Instant>| {
            if peer.connected {
                now - peer.heard > LOST_AFTER
            } else {
                since.is_some_and(|since| now - since > ANSWER_WITHIN)
            }
        };
        let offered = (!self.answer.is_empty()).then_some(self.joined_at);
        let lost =
            is_lost(&self.publisher, Some(self.joined_at)) || is_lost(&self.subscriber, offered);
        match self.lost_at {
            _ if !lost => self.lost_at = None,
            None => self.lost_at = Some(now + REASON_WAIT),
            Some(at) if at <= now => self.broken("the connection was lost"),
            Some(_) => {}
        }
        Ok(())
    }

    /// Loses the line to the server, or all of it, to see what happens then.
    pub fn break_off(&mut self, all: bool) {
        if all {
            self.broken("test");
        } else {
            self.resume();
        }
    }

    fn resume(&mut self) {
        if let Some(socket) = self.socket.take() {
            socket.task.abort();
        }
        if self.resuming.is_none() && !self.closed {
            let (base, token) = (self.base.clone(), self.token.clone());
            let back = get_back(base, token, self.sid.clone(), self.access.clone());
            self.resuming = Some(tokio::spawn(back));
        }
    }

    #[allow(deprecated)]
    fn back(&mut self, back: Back) {
        self.resuming = None;
        let (socket, renewed) = match back {
            Back::Yes(socket, renewed) => (socket, renewed),
            Back::No => return self.broken("the server went away"),
            Back::Never(reason) => {
                self.close(&reason, true);
                return;
            }
        };
        if let Some(token) = renewed {
            self.token = token;
        }
        self.socket = Some(socket);
        self.told_at = Instant::now();
        if self.answer_by.is_some() {
            self.answer_by = Some(Instant::now() + ANSWER_WITHIN);
        }
        let describe =
            |kind: &str, sdp: &str| (!sdp.is_empty()).then(|| describe(kind, sdp.to_string()));
        let here = self.people.iter().flat_map(|person| &person.tracks);
        let here = here.map(|track| track.sid.clone());
        let published = self.lines.iter().filter_map(|line| {
            Some(proto::TrackPublishedResponse {
                cid: line.cid.clone(),
                track: Some(line.taken.clone()?),
            })
        });
        let state = proto::SyncState {
            answer: describe("answer", &self.answer),
            offer: describe("offer", &self.offer),
            subscription: Some(proto::UpdateSubscription {
                track_sids: here.filter(|sid| self.subscribed.contains(sid)).collect(),
                subscribe: true,
                ..Default::default()
            }),
            publish_tracks: published.collect(),
            ..Default::default()
        };
        self.say(Ask::SyncState(state));
        for message in std::mem::take(&mut self.unsent) {
            self.say(message);
        }
        self.heard.push_back(Heard::Reachable);
    }

    // ── What we send ─────────────────────────────────────────────────────────

    /// The server never answers when we ask to send what we may not.
    fn may_send(&self, source: proto::TrackSource) -> bool {
        let Some(rights) = &self.rights else {
            return true;
        };
        let sources = &rights.can_publish_sources;
        rights.can_publish && (sources.is_empty() || sources.contains(&source.into()))
    }

    /// Sends this from now on, whenever we may.
    pub fn publish(&mut self, track: Track) {
        self.wanted.push(track);
        self.follow_rights();
    }

    pub fn unpublish(&mut self, id: u64) {
        self.wanted.retain(|track| track.id != id);
        self.take_down(id);
    }

    fn take_down(&mut self, id: u64) {
        let Some(at) = self.lines.iter().position(|line| line.track.id == id) else {
            return;
        };
        let line = self.lines.remove(at);
        if let Some(ssrc) = line.ssrc {
            self.publisher.forget(ssrc);
        }
        self.removed.extend(line.mid);
        // The others may have waited only for this one.
        if line.mid.is_some() || self.lines.iter().all(|line| line.taken.is_some()) {
            self.negotiate();
        }
        self.expect_no_more_than_needed();
    }

    /// The server never answers about a track that we don't want to send anymore.
    fn expect_no_more_than_needed(&mut self) {
        let is_waiting = self.pending.is_some() || self.lines.iter().any(|line| line.pt.is_none());
        self.answer_by = self.answer_by.filter(|_| is_waiting);
    }

    /// Stops what we may not send anymore, and goes on with what we may send again.
    fn follow_rights(&mut self) {
        for track in self.wanted.clone() {
            let line = self.lines.iter().any(|line| line.track.id == track.id);
            if self.may_send(track.source()) {
                if !line {
                    self.add(track);
                }
                continue;
            }
            if line {
                self.take_down(track.id);
            }
            // Nobody hears or sees it for now.
            self.heard.push_back(Heard::Watched(track.id, false));
            self.heard.push_back(Heard::Settled(track.id));
        }
    }

    #[allow(deprecated)]
    fn add(&mut self, track: Track) {
        self.lines_made += 1;
        let cid = format!("slyng-{}", self.lines_made);
        let is_video = track.codec.is_video();
        let layers: Vec<_> = is_video
            .then(|| proto::VideoLayer {
                quality: proto::VideoQuality::High.into(),
                width: track.width,
                height: track.height,
                bitrate: track.bitrate,
                ..Default::default()
            })
            .into_iter()
            .collect();
        let kind = if is_video {
            proto::TrackType::Video
        } else {
            proto::TrackType::Audio
        };
        let codecs = is_video.then(|| proto::SimulcastCodec {
            codec: track.codec.name().into(),
            cid: cid.clone(),
            layers: layers.clone(),
            ..Default::default()
        });
        let request = proto::AddTrackRequest {
            cid: cid.clone(),
            name: track.name.clone(),
            r#type: kind.into(),
            source: track.source().into(),
            width: track.width,
            height: track.height,
            encryption: proto::encryption::Type::Gcm.into(),
            simulcast_codecs: codecs.into_iter().collect(),
            layers,
            stereo: !is_video,
            disable_dtx: !is_video,
            disable_red: !is_video,
            ..Default::default()
        };
        self.lines.push(Line {
            track,
            cid,
            taken: None,
            mid: None,
            pt: None,
            ssrc: None,
            sequence: 1,
            cutter: Packetizer::new(),
        });
        self.expect_answer();
        self.say(Ask::AddTrack(request));
    }

    fn expect_answer(&mut self) {
        self.answer_by = Some(Instant::now() + ANSWER_WITHIN);
    }

    /// One offer at a time: what comes up meanwhile waits for the next round.
    fn negotiate(&mut self) {
        if self.pending.is_some() {
            self.again = true;
            return;
        }
        self.again = false;
        let mut change = self.publisher.rtc.sdp_api();
        if self.reliable.is_none() {
            change.add_channel_with_config(ChannelConfig {
                label: "_lossy".into(),
                ordered: false,
                reliability: Reliability::MaxRetransmits { retransmits: 0 },
                ..Default::default()
            });
            self.reliable = Some(change.add_channel("_reliable".into()));
        }
        for mid in self.removed.drain(..) {
            change.stop_media(mid);
        }
        for line in &mut self.lines {
            if line.taken.is_none() || line.mid.is_some() {
                continue;
            }
            let kind = if line.track.codec.is_video() {
                MediaKind::Video
            } else {
                MediaKind::Audio
            };
            // Without a stream the offer doesn't say which track is which, and
            // the server guesses.
            let (stream, cid) = (Some("slyng".into()), Some(line.cid.clone()));
            line.mid = Some(change.add_media(kind, Direction::SendOnly, stream, cid, None));
        }
        if let Some((offer, pending)) = change.apply() {
            self.pending = Some(pending);
            self.offer = resend_sound(&offer.to_sdp_string());
            self.expect_answer();
            self.say(Ask::Offer(describe("offer", self.offer.clone())));
        }
    }

    fn answered(&mut self, sdp: &str) -> Result<(), String> {
        let Some(pending) = self.pending.take() else {
            return Ok(());
        };
        let answer = SdpAnswer::from_sdp_string(sdp).map_err(|e| e.to_string())?;
        let change = self.publisher.rtc.sdp_api();
        change
            .accept_answer(pending, answer)
            .map_err(|e| e.to_string())?;
        self.drain()?;
        self.publisher.described();
        for line in self.lines.iter_mut().filter(|line| line.pt.is_none()) {
            let Some(mid) = line.mid else { continue };
            let mut direct = self.publisher.rtc.direct_api();
            if let Some(stream) = direct.stream_tx_by_mid(mid, None) {
                // `Peer` sends lost packets again itself.
                stream.set_rtx_cache(0, Duration::ZERO, None);
                let ssrc = stream.ssrc();
                self.publisher.keep(ssrc);
                line.ssrc = Some(ssrc);
            }
            line.pt = self
                .publisher
                .payload_type(mid, format_of(line.track.codec));
            if line.pt.is_none() {
                return Err(format!("the server takes no {}", line.track.codec.name()));
            }
            let sid = line.taken.as_ref().map_or("", |track| &track.sid);
            let id = line.track.id;
            let is_watched = !self.unwatched.contains(sid);
            self.heard.push_back(Heard::Watched(id, is_watched));
            self.heard.push_back(Heard::Settled(id));
        }
        let wanted: u32 = self.lines.iter().map(|line| line.track.bitrate).sum();
        let wanted = Bitrate::bps(u64::from(wanted));
        self.publisher.rtc.bwe().set_bitrate(Bitrate::ZERO, wanted);
        self.expect_no_more_than_needed();
        if self.again {
            self.negotiate();
        }
        Ok(())
    }

    /// Nothing waits for the server.
    pub fn is_quiet(&self) -> bool {
        self.closed || (self.pending.is_none() && self.removed.is_empty())
    }

    /// Whether `write` can send this now.
    pub fn is_ready(&self, id: u64) -> bool {
        let mut lines = self.lines.iter();
        self.publisher.connected && lines.any(|line| line.track.id == id && line.pt.is_some())
    }

    /// False if it can't go out right now.
    pub fn write(&mut self, id: u64, frame: &Frame, sealed: &[u8]) -> bool {
        let Some(line) = self.lines.iter_mut().find(|line| line.track.id == id) else {
            return false;
        };
        let (Some(mid), Some(pt), true) = (line.mid, line.pt, self.publisher.connected) else {
            return false;
        };
        let mut direct = self.publisher.rtc.direct_api();
        let Some(stream) = direct.stream_tx_by_mid(mid, None) else {
            return false;
        };
        let time = (frame.time * f64::from(frame.codec.clock_khz())).round() as u64 as u32;
        let (stats, sequence) = (&mut self.stats, &mut line.sequence);
        line.cutter.cut(frame, sealed, |payload, last| {
            stats.packets += 1;
            stats.bytes += payload.len() as u64;
            let packet = RtpWrite::new(pt, (*sequence).into(), time, frame.at, payload);
            *sequence += 1;
            stream.write_rtp(packet.marker(last).nackable(true));
        });
        stats.frames += 1;
        stats.late_ms = stats.late_ms.max(frame.at.elapsed().as_millis() as u64);
        let sent = self.publisher.tick().map_err(|e| e.to_string());
        if let Err(error) = sent.and_then(|()| self.drain()) {
            self.broken(&format!("the connection broke ({error})"));
        }
        true
    }

    /// To one person, or to everyone.
    #[allow(deprecated)]
    pub fn tell(&mut self, to: Option<&str>, topic: &str, payload: Vec<u8>) {
        let to: Vec<String> = to.map(String::from).into_iter().collect();
        let user = proto::UserPacket {
            payload,
            topic: Some(topic.into()),
            destination_identities: to.clone(),
            ..Default::default()
        };
        let packet = proto::DataPacket {
            kind: proto::data_packet::Kind::Reliable.into(),
            destination_identities: to,
            sequence: self.sequence,
            value: Some(proto::data_packet::Value::User(user)),
            ..Default::default()
        };
        self.sequence += 1;
        if self.untold.len() < MAX_UNTOLD {
            self.untold.push_back(packet.encode_to_vec());
        }
        if let Err(error) = self.flush() {
            self.broken(&format!("the connection broke ({error})"));
        }
    }

    fn flush(&mut self) -> Result<(), String> {
        while self.reliable_open && !self.closed {
            let Some(data) = self.untold.front() else {
                break;
            };
            let Some(mut channel) = self.reliable.and_then(|id| self.publisher.rtc.channel(id))
            else {
                break;
            };
            // No room: it goes on with the next thing that arrives.
            if !channel.write(true, data).map_err(|e| e.to_string())? {
                break;
            }
            self.untold.pop_front();
            self.drain_publisher()?;
        }
        Ok(())
    }

    // ── What we get ──────────────────────────────────────────────────────────

    pub fn listen(&mut self, listen: Listen) {
        self.listen = listen;
        self.subscribe();
    }

    /// Asks for the tracks of others, if the program wants them.
    fn subscribe(&mut self) {
        let Listen { audio, video } = self.listen;
        let tracks = self.people.iter().flat_map(|person| &person.tracks);
        let new: Vec<_> = tracks
            .filter(|track| match track.r#type() {
                proto::TrackType::Audio => audio,
                proto::TrackType::Video => video,
                _ => false,
            })
            .filter(|track| is_worth_having(&track.name) && !self.subscribed.contains(&track.sid))
            .map(|track| track.sid.clone())
            .collect();
        if new.is_empty() {
            return;
        }
        self.subscribed.extend(new.iter().cloned());
        self.say(Ask::Subscription(proto::UpdateSubscription {
            track_sids: new,
            subscribe: true,
            ..Default::default()
        }));
    }

    /// Not more than once a second for each track.
    pub fn ask_for_keyframe(&mut self, sid: &str) {
        let now = Instant::now();
        let asked = self.keyframe_asked.get(sid);
        if asked.is_some_and(|at| now - *at < KEYFRAME_EVERY) {
            return;
        }
        let Some((mid, _)) = self.mids.iter().find(|(_, own)| *own == sid) else {
            return;
        };
        let mut direct = self.subscriber.rtc.direct_api();
        if let Some(stream) = direct.stream_rx_by_mid(*mid, None) {
            stream.request_keyframe(KeyframeRequestKind::Pli);
            self.keyframe_asked.insert(sid.into(), now);
        }
    }

    fn hear(&mut self, message: Tell) -> Result<(), String> {
        match message {
            Tell::Offer(offer) => {
                // The server uses places again for other tracks.
                self.mids = tracks_in(&offer.sdp);
                let offer = SdpOffer::from_sdp_string(&offer.sdp).map_err(|e| e.to_string())?;
                let change = self.subscriber.rtc.sdp_api();
                let answer = change.accept_offer(offer).map_err(|e| e.to_string())?;
                if self.answer.is_empty() {
                    self.joined_at = Instant::now();
                }
                self.answer = answer.to_sdp_string();
                self.say(Ask::Answer(describe("answer", self.answer.clone())));
                self.drain()?;
                self.subscriber.described();
            }
            Tell::Answer(answer) => self.answered(&answer.sdp)?,
            Tell::Trickle(trickle) => {
                let init: serde_json::Value =
                    serde_json::from_str(&trickle.candidate_init).unwrap_or_default();
                let candidate = init["candidate"].as_str().unwrap_or_default().to_string();
                match trickle.target() {
                    proto::SignalTarget::Publisher => self.publisher.add_remote(candidate),
                    proto::SignalTarget::Subscriber => self.subscriber.add_remote(candidate),
                }
            }
            Tell::TrackPublished(published) => {
                let line = self.lines.iter_mut().find(|line| line.cid == published.cid);
                if let Some(line) = line {
                    line.taken = published.track;
                }
                // All in one round.
                if self.lines.iter().all(|line| line.taken.is_some()) {
                    self.negotiate();
                }
            }
            Tell::Update(update) => {
                for person in update.participants {
                    self.update(person);
                }
                self.subscribe();
            }
            Tell::SubscribedQualityUpdate(update) => {
                let codecs = update.subscribed_codecs.iter();
                let is_watched = codecs
                    .flat_map(|codec| &codec.qualities)
                    .any(|quality| quality.enabled);
                let sid = update.track_sid;
                let is_it = |line: &&Line| line.taken.as_ref().is_some_and(|t| t.sid == sid);
                let line = self.lines.iter().find(is_it);
                if let Some(line) = line.filter(|line| line.pt.is_some()) {
                    self.heard
                        .push_back(Heard::Watched(line.track.id, is_watched));
                }
                if is_watched {
                    self.unwatched.remove(&sid);
                } else {
                    self.unwatched.insert(sid);
                }
            }
            Tell::RefreshToken(token) => self.token = token,
            Tell::Leave(leave) => match leave.action() {
                proto::leave_request::Action::Resume => self.resume(),
                action => {
                    let is_final = action != proto::leave_request::Action::Reconnect;
                    self.close(reason_of(leave.reason()), is_final);
                }
            },
            _ => {}
        }
        Ok(())
    }

    fn update(&mut self, person: proto::ParticipantInfo) {
        if person.sid == self.sid {
            if person.permission.is_some() {
                self.rights = person.permission;
            }
            return self.follow_rights();
        }
        let known = self.people.iter().position(|own| own.sid == person.sid);
        if person.state() == proto::participant_info::State::Disconnected {
            if let Some(at) = known {
                self.people.remove(at);
                self.heard.push_back(Heard::Left(person));
            }
            return;
        }
        if let Some(at) = known {
            self.people[at] = person;
            return;
        }
        // Back before the server noticed that they were gone, which it doesn't say.
        let is_older = |own: &proto::ParticipantInfo| own.identity == person.identity;
        while let Some(at) = self.people.iter().position(is_older) {
            let older = self.people.remove(at);
            self.heard.push_back(Heard::Left(older));
        }
        self.people.push(person.clone());
        self.heard.push_back(Heard::Joined(person));
    }

    fn remote(&self, mid: Mid) -> Option<Remote> {
        let sid = self.mids.get(&mid)?;
        self.people.iter().find_map(|person| {
            let track = person.tracks.iter().find(|track| track.sid == *sid)?;
            Some(Remote {
                did: person.identity.clone(),
                sid: sid.clone(),
                source: track.source(),
                is_video: track.r#type() == proto::TrackType::Video,
            })
        })
    }

    fn drain(&mut self) -> Result<(), String> {
        self.drain_publisher()?;
        self.drain_subscriber()?;
        if !self.untold.is_empty() {
            self.flush()?;
        }
        self.stats.connected = self.publisher.connected;
        self.stats.dropped = self.publisher.dropped + self.subscriber.dropped;
        self.stats.resent = self.publisher.resent;
        Ok(())
    }

    fn drain_publisher(&mut self) -> Result<(), String> {
        while let Some(event) = self.publisher.poll().map_err(|e| e.to_string())? {
            match event {
                Event::ChannelOpen(id, _) if Some(id) == self.reliable => self.reliable_open = true,
                Event::KeyframeRequest(request) => {
                    let line = self.lines.iter().find(|line| line.mid == Some(request.mid));
                    if let Some(line) = line {
                        self.heard.push_back(Heard::KeyframeNeeded(line.track.id));
                    }
                }
                Event::EgressBitrateEstimate(BweKind::Twcc { estimate, .. }) => {
                    self.stats.estimate = estimate.as_u64()
                }
                Event::MediaEgressStats(stats) => {
                    self.stats.loss = stats.loss.unwrap_or(0.0);
                }
                Event::PeerStats(stats) => {
                    self.stats.rtt_ms = stats.rtt.map_or(0.0, |rtt| rtt.as_secs_f32() * 1000.0);
                    if let Some(pair) = stats.selected_candidate_pair {
                        self.stats.protocol = pair.protocol.to_string();
                    }
                }
                _ => {}
            }
        }
        Ok(())
    }

    fn drain_subscriber(&mut self) -> Result<(), String> {
        while let Some(event) = self.subscriber.poll().map_err(|e| e.to_string())? {
            match event {
                Event::ChannelOpen(_, label) if label == "_reliable" => {
                    self.heard.push_back(Heard::Reachable);
                }
                Event::ChannelData(data) => {
                    let Ok(packet) = proto::DataPacket::decode(&data.data[..]) else {
                        continue;
                    };
                    self.message(packet);
                }
                Event::RtpPacket(packet) if !packet.payload.is_empty() => {
                    let mut direct = self.subscriber.rtc.direct_api();
                    let mid = direct
                        .stream_rx(&packet.header.ssrc)
                        .map(|stream| stream.mid());
                    if let Some(remote) = mid.and_then(|mid| self.remote(mid)) {
                        self.heard.push_back(Heard::Media(remote, packet));
                    }
                }
                _ => {}
            }
        }
        Ok(())
    }

    #[allow(deprecated)]
    fn message(&mut self, packet: proto::DataPacket) {
        let Some(proto::data_packet::Value::User(user)) = packet.value else {
            return;
        };
        let from = if packet.participant_identity.is_empty() {
            user.participant_identity
        } else {
            packet.participant_identity
        };
        self.heard.push_back(Heard::Data {
            from,
            topic: user.topic.unwrap_or_default(),
            payload: user.payload,
        });
    }
}

/// Which track is at which place in the server's description.
fn tracks_in(sdp: &str) -> HashMap<Mid, String> {
    let sections = sdp.split("\nm=").skip(1);
    let of = |section: &str| {
        let value = |name: &str| section.lines().find_map(|line| line.strip_prefix(name));
        let track = value("a=msid:")?.split_whitespace().nth(1)?;
        Some((Mid::from(value("a=mid:")?.trim()), track.to_string()))
    };
    sections.filter_map(of).collect()
}

/// Asks the server to say which sound packets got lost. str0m only offers that
/// for pictures.
fn resend_sound(sdp: &str) -> String {
    let mut out = String::with_capacity(sdp.len() + 64);
    for line in sdp.lines() {
        out.push_str(line);
        out.push_str("\r\n");
        let format = line
            .strip_prefix("a=rtpmap:")
            .and_then(|rest| rest.split_once(' '));
        if let Some((format, _)) = format.filter(|(_, name)| name.starts_with("opus/")) {
            out.push_str(&format!("a=rtcp-fb:{format} nack\r\n"));
        }
    }
    out
}

fn describe(kind: &str, sdp: String) -> proto::SessionDescription {
    proto::SessionDescription {
        r#type: kind.into(),
        sdp,
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_tracks_in_a_description() {
        let sdp = "v=0\r\nm=application 9\r\na=mid:0\r\nm=audio 9\r\na=mid:1\r\na=msid:PA_x|1 TR_a\r\nm=video 9\r\na=msid:PA_x TR_v\r\na=mid:2\r\n";
        let found = tracks_in(sdp);
        assert_eq!(found.len(), 2);
        assert_eq!(found[&Mid::from("1")], "TR_a");
        assert_eq!(found[&Mid::from("2")], "TR_v");
    }

    #[test]
    fn asks_for_lost_sound() {
        let sdp = resend_sound("a=rtpmap:111 opus/48000/2\r\na=rtpmap:96 VP8/90000\r\n");
        assert!(sdp.contains("a=rtcp-fb:111 nack\r\n") && !sdp.contains("fb:96"));
    }

    #[test]
    fn takes_only_one_version_of_streams() {
        let worth = ["", "microphone", "stream-0a1b-v1", "stream-0a1b-a1"];
        assert!(worth.iter().all(|name| is_worth_having(name)));
        assert!(!is_worth_having("stream-0a1b-v2"));
    }
}

#[cfg(test)]
#[path = "livekit_tests.rs"]
mod server_tests;
