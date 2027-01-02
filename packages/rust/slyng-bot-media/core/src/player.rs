//! Plays files and streams into calls. A player is for one call, and a broadcast
//! for any number of them. What a broadcast plays is read and encoded once. Each
//! call encrypts and sends it for itself, as nothing about keys or packets may
//! be the same in two calls. The same as `player.ts` of `@slyng/bot`.
//!
//! Everything about one of them is behind one lock, which is only ever held for
//! a moment. Nobody may hold the locks of two at once.

use std::collections::VecDeque;
use std::future::Future;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};

use futures_util::future::{join_all, BoxFuture, FutureExt, Shared as SharedFuture};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::{mpsc, oneshot, watch, Notify};

use crate::call::{Call, Note, Output, TrackEvents, TrackOptions, ASK_TOPIC, CONTROL_TOPIC};
use crate::error::PlayerError;
use crate::ffmpeg::{
    self, encoder_name, is_picky, Decoder, Decoding, EncodedFrames, Found, Outputs, Picture,
    RawPictures, RawSize, Samples, Version,
};
use crate::frame::{Codec, Frame};
use crate::opus;
use crate::playout::{Item, Playout, Tick, LATE};
use crate::runtime;
use crate::source::{open_input, Input, PlaySource, SourceOptions};
use crate::stream::{Press, StreamSender};
use crate::subtitles::{self, text_at, Cue, Cues};

const SOUND_BITRATE: i32 = 128_000;
/// Without anything new from the source for this long, open it again.
const SILENCE: f64 = 20_000.0;
const RETRY: [u64; 6] = [1000, 2000, 4000, 8000, 15_000, 30_000];
const MAX_RETRIES: usize = 8;
/// After playing for so long, earlier failures don't count anymore.
const STEADY: f64 = 30_000.0;
/// A call that comes on later waits this long for word of what is watched there,
/// before every version is encoded just in case.
const WORD: Duration = Duration::from_secs(3);
/// Let a slow computer leave out pictures rather than fall behind.
const MAX_WAITING: usize = 45;
/// How often a picture that stands still is sent. Every second one is a keyframe.
const STILL: f64 = 1000.0;
/// So much earlier than it is sent, as what comes after it may be a little late.
const STILL_EARLY: f64 = 200.0;
const NO_PICTURE: &str =
    "There is no picture from here on. Start earlier, or play only the sound of this";
/// What a stream can have at most.
const MAX_PICTURES: usize = 8;
const MAX_SOUNDS: usize = 16;
const MAX_SUBTITLES: usize = 32;
/// What can be offered on the picture.
const CONTROLS: [&str; 4] = ["pause", "seek", "next", "previous"];
/// How often viewers hear where it is, even if nothing changes.
const STATE_EVERY: Duration = Duration::from_secs(10);

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PictureOptions {
    pub codec: String,
    /// The picture is made to fit in this, never bigger. Default 1280 by 720.
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// Default 30.
    pub fps: Option<f64>,
    /// Bits per second. Default 2.5 million.
    pub bitrate: Option<u32>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SoundOptions {
    /// Which one of the source. Without it, the first there is.
    pub index: Option<u32>,
    /// Such as `en` or `pt-BR`.
    pub language: Option<String>,
    pub label: Option<String>,
    pub kind: Option<String>,
}

/// One of the source, or a file or address of its own, such as an `.srt` file.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SubtitleOptions {
    pub index: Option<u32>,
    pub source: Option<String>,
    /// False if a probe said that these are pictures.
    pub text: Option<bool>,
    pub language: Option<String>,
    pub label: Option<String>,
    pub kind: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PlayOptions {
    /// Versions of the picture for each viewer's app to choose from, instead of
    /// the one that `width`, `height`, `fps` and `bitrate` describe.
    pub video: Option<Vec<PictureOptions>>,
    /// Sound tracks to choose from, the usual one first.
    pub audio: Option<Vec<SoundOptions>>,
    pub subtitles: Vec<SubtitleOptions>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    pub bitrate: Option<u32>,
    /// Leave out the picture.
    pub audio_only: bool,
    /// Where to start, in milliseconds. Not for live streams.
    pub start: f64,
    /// Whether this happens now. Found out by itself.
    pub live: Option<bool>,
    /// How many minutes each viewer may go back in a live stream.
    pub rewind: Option<f64>,
    /// Buttons that viewers get on the picture: `pause`, `seek`, `next` and
    /// `previous`. Pressing one only causes `PlayerEvent::Control`.
    pub controls: Vec<String>,
    pub allow_files: bool,
    pub allow_local: bool,
    pub user_agent: Option<String>,
    pub ffmpeg: Option<String>,
}

impl PlayOptions {
    fn source(&self) -> SourceOptions {
        SourceOptions {
            allow_files: self.allow_files,
            allow_local: self.allow_local,
            user_agent: self.user_agent.clone(),
            ffmpeg: self.ffmpeg.clone(),
        }
    }

    fn versions(&self) -> Result<Vec<Version>, PlayerError> {
        if self
            .rewind
            .is_some_and(|minutes| !minutes.is_finite() || minutes < 0.0)
        {
            let message = "The minutes to go back can only be a number from 0. Without it, it is up to the viewer";
            return Err(PlayerError::new("invalid", message));
        }
        let mut controls = self.controls.iter();
        if let Some(unknown) = controls.find(|own| !CONTROLS.contains(&&own[..])) {
            let message = format!("There is no control called {unknown}");
            return Err(PlayerError::new("invalid", message));
        }
        if self.audio_only {
            return Ok(Vec::new());
        }
        match &self.video {
            Some(versions) => versions.iter().map(read_version).collect(),
            None => Ok(vec![read_version(&PictureOptions {
                codec: "vp8".into(),
                width: self.width.or(Some(1280)),
                height: self.height.or(Some(720)),
                fps: self.fps,
                bitrate: self.bitrate,
            })?]),
        }
    }
}

fn even(size: f64) -> u32 {
    ((size / 2.0).round() * 2.0).max(2.0) as u32
}

fn read_version(options: &PictureOptions) -> Result<Version, PlayerError> {
    let codec = Codec::parse(&options.codec).filter(|codec| codec.is_video());
    let codec = codec.ok_or_else(|| {
        PlayerError::new(
            "invalid",
            format!("There is no format called {}", options.codec),
        )
    })?;
    let fps = options.fps.unwrap_or(30.0);
    let bitrate = options.bitrate.unwrap_or(2_500_000);
    if !fps.is_finite() || fps <= 0.0 || bitrate == 0 {
        let message = "Pictures per second and bitrate have to be more than 0";
        return Err(PlayerError::new("invalid", message));
    }
    let height = match (options.height, options.width) {
        (Some(height), _) => height,
        (None, Some(width)) => even(f64::from(width) * 9.0 / 16.0),
        _ => 720,
    };
    let width = options
        .width
        .unwrap_or_else(|| even(f64::from(height) * 16.0 / 9.0));
    if width == 0 || height == 0 {
        return Err(PlayerError::new("invalid", "A picture can't have no size"));
    }
    let picture = Picture { width, height, fps };
    Ok(Version {
        codec,
        picture,
        bitrate,
    })
}

/// In the shape the picture already has, and never bigger.
fn fitted(version: Version, size: &RawSize) -> Version {
    let (width, height) = (f64::from(size.width), f64::from(size.height));
    let Picture {
        width: w,
        height: h,
        fps,
    } = version.picture;
    let scale = (f64::from(w) / width).min(f64::from(h) / height).min(1.0);
    let picture = Picture {
        width: even(width * scale),
        height: even(height * scale),
        fps,
    };
    Version { picture, ..version }
}

fn mime(codec: Codec) -> &'static str {
    match codec {
        Codec::Opus => "audio/opus",
        Codec::Vp8 => "video/VP8",
        Codec::Vp9 => "video/VP9;profile-id=0",
        Codec::H264 => {
            "video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f"
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlayerState {
    Idle,
    Buffering,
    Playing,
    Paused,
}

impl PlayerState {
    pub fn name(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Buffering => "buffering",
            Self::Playing => "playing",
            Self::Paused => "paused",
        }
    }
}

#[derive(Clone)]
pub enum PlayerEvent {
    /// Playing, paused, or waiting for the source or the connection to the call.
    State(PlayerState),
    /// Played to the end. Not after `stop`.
    Ended,
    /// It broke off for good. If it never starts, only `play` fails.
    Error(PlayerError),
    /// `seek` was called. It goes on from there once it has read that part.
    Seeked(f64),
    /// The tag of what was put on, or None if nothing is on anymore.
    SourceChange(Option<u64>),
    /// This call gets it from now on.
    Attached(Call),
    /// This call doesn't get it anymore, with an error if nobody asked for that.
    Detached(Call, Option<PlayerError>),
    /// Someone in this call started to watch the picture, or the last one stopped.
    Viewers(Call, bool),
    /// Someone with this DID pressed one of the `controls`. Nothing has happened yet.
    Control(Call, String, Press),
}

/// Called with a lock held, so it may only put the event somewhere, and not call
/// anything here or wait for anything.
pub type OnPlayerEvent = Arc<dyn Fn(PlayerEvent) + Send + Sync>;

type Closing = SharedFuture<BoxFuture<'static, ()>>;

/// What a call is showing. One thing at a time.
#[derive(Default)]
pub(crate) struct Slot {
    /// Doesn't keep it, as it keeps the call.
    source: Option<Weak<Shared>>,
    /// It is about to show something else.
    taken: bool,
    /// What isn't shared there anymore, or won't be in a moment.
    closing: Option<Closing>,
}

/// A player or a broadcast. Goes on by itself until `stop`, as long as anything is on.
#[derive(Clone)]
pub struct Playback(Arc<Shared>);

struct Shared {
    key: u64,
    /// For one call, what happens there happens to all of it.
    only: Option<Call>,
    on_event: OnPlayerEvent,
    inner: Mutex<Inner>,
}

impl Slot {
    fn source(&self) -> Option<Playback> {
        self.source.as_ref()?.upgrade().map(Playback)
    }

    fn shows(&self, playback: &Playback) -> bool {
        let source = self.source.as_ref();
        source.is_some_and(|own| std::ptr::eq(own.as_ptr(), Arc::as_ptr(&playback.0)))
    }
}

impl Drop for Shared {
    fn drop(&mut self) {
        if let Ok(inner) = self.inner.get_mut() {
            for Attached { call, note, .. } in &inner.attached {
                call.off_note(*note);
            }
        }
    }
}

struct Inner {
    session: Option<Session>,
    state: PlayerState,
    /// Calls that get this, also while nothing plays.
    attached: Vec<Attached>,
    loudness: f64,
    /// For things that come after another to be told apart.
    last_id: u64,
}

struct Attached {
    call: Call,
    /// For this call alone.
    paused: bool,
    note: u64,
}

/// A version of the picture, for as long as it is offered.
struct Offered {
    version: Version,
    encoder: Option<Encoder>,
}

/// Encodes one version of the picture, and lets it out when it is due.
struct Encoder {
    id: u64,
    input: mpsc::UnboundedSender<Arc<Vec<u8>>>,
    waiting: Arc<AtomicUsize>,
    /// How long each picture is.
    each: f64,
    next: f64,
    /// Times of the pictures being encoded.
    fed: VecDeque<f64>,
    ready: VecDeque<(Vec<u8>, f64)>,
    due: VecDeque<(f64, f64)>,
    /// It stops when this is gone.
    _stop: oneshot::Sender<()>,
}

impl Encoder {
    /// A bare picture, ahead of time.
    fn feed(&mut self, item: &Item) {
        // Fewer a second than the source has.
        if item.time < self.next - 1.0 {
            return;
        }
        self.next = (self.next + self.each).max(item.time);
        if self.waiting.load(Ordering::Relaxed) > MAX_WAITING {
            return;
        }
        self.fed.push_back(item.time);
        self.waiting.fetch_add(1, Ordering::Relaxed);
        let _ = self.input.send(item.data.clone());
    }

    /// The next one that belongs on the screen by now, and since when.
    fn take(&mut self) -> Option<(Vec<u8>, f64)> {
        let (_, time) = self.ready.front()?;
        while self.due.front().is_some_and(|(due, _)| due < time) {
            self.due.pop_front();
        }
        let (_, at) = *self.due.front()?;
        let (data, _) = self.ready.pop_front()?;
        Some((data, at))
    }
}

#[derive(Default)]
struct FeedPicture {
    output: Option<Output>,
    /// None while the server hasn't said so yet.
    watched: Option<bool>,
    /// It has had a keyframe to build on.
    begun: bool,
    /// When the last picture was for. The next one can't be before it.
    last_at: f64,
}

impl FeedPicture {
    /// What comes late is moved rather than left out. Otherwise a call that goes
    /// on would never begin again, as the picture it stood at is always newer.
    fn write(&mut self, frame: &Arc<Frame>, at: f64) -> bool {
        let Some(output) = &self.output else {
            return false;
        };
        if at > self.last_at {
            self.last_at = at;
            output.write(frame);
            return true;
        }
        let at = self.last_at + 1.0;
        let Some(moved) = Frame::new(frame.codec, frame.data.clone(), at, instant(at)) else {
            return false;
        };
        self.last_at = at;
        output.write(&Arc::new(moved));
        true
    }
}

/// The picture a paused call stands still at. It is sent again and again, for
/// those who come later or whose app takes another version.
struct Still {
    id: u64,
    picture: Arc<Vec<u8>>,
    /// For each version, if someone needs it.
    encoders: Vec<Option<Encoder>>,
    count: u32,
}

impl Still {
    fn repeat(&mut self, at: f64) {
        let time = f64::from(self.count) * STILL;
        self.count += 1;
        for encoder in self.encoders.iter_mut().flatten() {
            let data = self.picture.clone();
            encoder.feed(&Item { data, time });
            encoder.due.push_back((time, at));
        }
    }
}

/// What one call gets of a session.
struct Feed {
    id: u64,
    call: Call,
    sender: StreamSender,
    /// For each version.
    pictures: Vec<FeedPicture>,
    sounds: Vec<Option<Output>>,
    /// The viewers know what there is.
    sharing: bool,
    /// As last told with `Viewers`.
    watching: bool,
    paused: bool,
    /// Which one, until it goes on and the first picture after that is there.
    still: Option<u64>,
}

impl Feed {
    fn needs_still(&self, still: u64, version: usize, all_paused: bool) -> bool {
        let picture = &self.pictures[version];
        self.still == Some(still)
            && picture.output.is_some()
            && picture.watched != Some(false)
            && (all_paused || self.paused || !picture.begun)
    }
}

struct Sound {
    options: SoundOptions,
    encoder: Option<opus::Encoder>,
    /// What the last packet was played at, to get to a new volume smoothly.
    loudness: f64,
}

struct Subtitles {
    options: SubtitleOptions,
    cues: Vec<Cue>,
}

struct Session {
    id: u64,
    tag: u64,
    input: Input,
    options: PlayOptions,
    /// What the source is made to fit. None for sound only.
    picture: Option<Picture>,
    versions: Vec<Offered>,
    sounds: Vec<Sound>,
    subtitles: Vec<Subtitles>,
    /// Set once it is known what there is to offer.
    shared: bool,
    feeds: Vec<Feed>,
    size: Option<RawSize>,
    /// Set once ffmpeg refused a playlist for the names in it.
    tolerant: bool,
    live: bool,
    duration: Option<f64>,
    paused: bool,
    decoded: Option<(u64, Arc<Decoder>)>,
    /// The one whose first picture is there, which is never `decoded` right after a seek.
    ready: Option<u64>,
    playout: Option<Playout>,
    /// Where a seek goes, until `playout` is there as well.
    goal: Option<f64>,
    /// The bare picture that was due last.
    shown: Option<Arc<Vec<u8>>>,
    stills: Vec<Still>,
    /// When to send them again.
    still_at: Option<f64>,
    /// Readers wait for this to see whether there is room.
    room: Arc<Notify>,
    /// When to go on, and something to wait for if that changes.
    tick_at: Option<f64>,
    wake: Arc<Notify>,
    last_data: f64,
    playing_since: Option<f64>,
    failures: usize,
    /// Set while waiting to open the source again.
    retry: Option<u64>,
    started: Option<oneshot::Sender<Result<(), PlayerError>>>,
}

impl Session {
    fn track_of_sound(&self, index: usize) -> usize {
        index + usize::from(self.picture.is_some())
    }

    fn stop_encoders(&mut self) {
        for offered in &mut self.versions {
            offered.encoder = None;
        }
    }

    fn can_seek(&self) -> bool {
        self.input.seekable && self.duration.is_some() && !self.live
    }

    fn can_pause(&self) -> bool {
        !self.live || self.input.remote
    }

    /// To each call where it is watched, beginning with a keyframe. There is one
    /// every two seconds, so calls never ask the encoder for more of them, which
    /// everyone else would pay for.
    fn send_pictures(&mut self, version: usize) {
        let Some(offered) = self.versions.get_mut(version) else {
            return;
        };
        while let Some((data, at)) = offered.encoder.as_mut().and_then(Encoder::take) {
            let codec = offered.version.codec;
            let Some(frame) = Frame::new(codec, data, at, instant(at)).map(Arc::new) else {
                continue;
            };
            for feed in self.feeds.iter_mut().filter(|feed| !feed.paused) {
                let picture = &mut feed.pictures[version];
                if picture.watched == Some(false) || !(picture.begun || frame.keyframe) {
                    continue;
                }
                picture.begun |= picture.write(&frame, at);
            }
        }
    }

    fn send_stills(&mut self, id: u64, version: usize) {
        let Some(still) = self.stills.iter_mut().find(|still| still.id == id) else {
            return;
        };
        let codec = self.versions[version].version.codec;
        while let Some((data, at)) = still.encoders[version].as_mut().and_then(Encoder::take) {
            let Some(frame) = Frame::new(codec, data, at, instant(at)).map(Arc::new) else {
                continue;
            };
            for feed in &mut self.feeds {
                if feed.needs_still(id, version, self.paused) {
                    feed.pictures[version].write(&frame, at);
                }
            }
        }
    }

    fn send_sound(&mut self, index: usize, pcm: &[u8], at: f64, loudness: f64) {
        let outputs = self.feeds.iter().filter(|feed| !feed.paused);
        let mut outputs = outputs
            .filter_map(|feed| feed.sounds[index].as_ref())
            .peekable();
        if outputs.peek().is_none() || now() - at > LATE {
            return;
        }
        let sound = &mut self.sounds[index];
        if sound.encoder.is_none() {
            sound.encoder = opus::Encoder::new(SOUND_BITRATE);
        }
        let step = (loudness - sound.loudness) / (pcm.len() / 2) as f64;
        let scaled = |(at, two): (usize, &[u8; 2])| {
            let sample = f64::from(i16::from_le_bytes(*two));
            (sample * (sound.loudness + step * at as f64)).round() as i16
        };
        let (pairs, _) = pcm.as_chunks();
        let samples: Vec<i16> = pairs.iter().enumerate().map(scaled).collect();
        sound.loudness = loudness;
        let packet = sound
            .encoder
            .as_mut()
            .and_then(|encoder| encoder.encode(&samples));
        let frame = packet.and_then(|data| Frame::new(Codec::Opus, data, at, instant(at)));
        if let Some(frame) = frame.map(Arc::new) {
            outputs.for_each(|output| output.write(&frame));
        }
    }
}

static EPOCH: LazyLock<Instant> = LazyLock::new(Instant::now);

/// Milliseconds since some moment, which is always the same.
fn now() -> f64 {
    EPOCH.elapsed().as_secs_f64() * 1000.0
}

fn instant(at: f64) -> Instant {
    *EPOCH + Duration::from_secs_f64(at.max(0.0) / 1000.0)
}

fn stopped(message: &str) -> PlayerError {
    PlayerError::new("stopped", message)
}

fn left() -> PlayerError {
    PlayerError::new("left", "The bot is not in the call anymore")
}

impl Inner {
    fn new_id(&mut self) -> u64 {
        self.last_id += 1;
        self.last_id
    }

    fn session(&mut self, id: u64) -> Option<&mut Session> {
        self.session.as_mut().filter(|session| session.id == id)
    }

    /// The session, if this is still what reads its source.
    fn decoding(&mut self, id: u64) -> Option<&mut Session> {
        let is_it = |session: &&mut Session| matches!(session.decoded, Some((own, _)) if own == id);
        self.session.as_mut().filter(is_it)
    }

    fn feed(&mut self, id: u64) -> Option<&mut Feed> {
        let feeds = &mut self.session.as_mut()?.feeds;
        feeds.iter_mut().find(|feed| feed.id == id)
    }

    /// Tells the viewers in these calls where it is, or one of them.
    fn send_state(&mut self, to: Option<&str>, is_meant: impl Fn(&Feed) -> bool) {
        let state = self.state;
        let Some(session) = self.session.as_mut() else {
            return;
        };
        if state == PlayerState::Idle {
            return;
        }
        let position = || session.playout.as_ref().map(|own| own.position(now()));
        let position = session.goal.or_else(position).unwrap_or(0.0).max(0.0);
        for feed in session.feeds.iter_mut().filter(|feed| is_meant(feed)) {
            let state = if feed.paused {
                PlayerState::Paused
            } else {
                state
            };
            let name = state.name();
            feed.sender.send_state(to, name, position, session.duration);
        }
    }
}

enum Frames {
    Pictures(RawPictures),
    Sound(Samples),
}

impl Frames {
    async fn next(&mut self) -> Option<(Vec<u8>, f64)> {
        match self {
            Self::Pictures(pictures) => pictures.next().await,
            Self::Sound(samples) => samples.next().await,
        }
    }
}

type Size = watch::Receiver<Option<Option<RawSize>>>;

impl Playback {
    /// Plays into one call, with a position of its own. A film waits while the
    /// call is away.
    pub fn player(key: u64, call: Call, on_event: OnPlayerEvent) -> Self {
        Self::new(key, Some(call), on_event)
    }

    /// Something that any number of calls can show, all at the same point. It
    /// belongs to none of them, and goes on when there are none: then the
    /// source is only read and nothing encoded.
    pub fn broadcast(key: u64, on_event: OnPlayerEvent) -> Self {
        Self::new(key, None, on_event)
    }

    fn new(key: u64, only: Option<Call>, on_event: OnPlayerEvent) -> Self {
        let inner = Inner {
            session: None,
            state: PlayerState::Idle,
            attached: Vec::new(),
            loudness: 1.0,
            last_id: 0,
        };
        Self(Arc::new(Shared {
            key,
            only,
            on_event,
            inner: Mutex::new(inner),
        }))
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.inner.lock().unwrap()
    }

    fn emit(&self, event: PlayerEvent) {
        (self.0.on_event)(event);
    }

    /// What you said to know it by.
    pub fn key(&self) -> u64 {
        self.0.key
    }

    pub fn is_broadcast(&self) -> bool {
        self.0.only.is_none()
    }

    pub fn state(&self) -> PlayerState {
        self.lock().state
    }
    /// The tag of what is on.
    pub fn source(&self) -> Option<u64> {
        self.lock().session.as_ref().map(|session| session.tag)
    }
    /// In milliseconds.
    pub fn position(&self) -> f64 {
        let inner = self.lock();
        let playout = inner
            .session
            .as_ref()
            .and_then(|session| session.playout.as_ref());
        playout.map_or(0.0, |playout| playout.position(now()).max(0.0))
    }
    /// In milliseconds. None for live streams, and until known.
    pub fn duration(&self) -> Option<f64> {
        self.lock().session.as_ref()?.duration
    }
    pub fn is_live(&self) -> bool {
        self.lock()
            .session
            .as_ref()
            .is_some_and(|session| session.live)
    }
    /// Whether `seek` works with what is on. Not for live streams, nor before it starts.
    pub fn can_seek(&self) -> bool {
        self.lock().session.as_ref().is_some_and(Session::can_seek)
    }
    /// Whether `pause` works with what is on. Something live can only be paused
    /// if it has an address to open again at the present.
    pub fn can_pause(&self) -> bool {
        self.lock().session.as_ref().is_some_and(Session::can_pause)
    }
    /// 1 is as loud as the source.
    pub fn volume(&self) -> f64 {
        self.lock().loudness
    }
    /// From 0 to 2. Works right away.
    pub fn set_volume(&self, volume: f64) -> Result<(), PlayerError> {
        if !(0.0..=2.0).contains(&volume) {
            return Err(PlayerError::new("invalid", "The volume goes from 0 to 2"));
        }
        self.lock().loudness = volume;
        Ok(())
    }
    /// Something is on, or about to be.
    pub fn is_on(&self) -> bool {
        self.lock().session.is_some()
    }
    /// The calls that get this.
    pub fn calls(&self) -> Vec<Call> {
        self.lock()
            .attached
            .iter()
            .map(|own| own.call.clone())
            .collect()
    }
    /// Whether someone watches the picture, in this call or in any.
    pub fn is_watched(&self, call: Option<&Call>) -> bool {
        let inner = self.lock();
        let mut feeds = inner.session.iter().flat_map(|session| &session.feeds);
        feeds.any(|feed| feed.watching && call.is_none_or(|call| feed.call == *call))
    }

    /// Plays this instead of whatever is on, right away. What comes back is done
    /// when it starts, or fails if it can't. `tag` is to know it by.
    pub fn play(
        &self,
        source: PlaySource,
        options: PlayOptions,
        tag: u64,
    ) -> impl Future<Output = Result<(), PlayerError>> + Send + 'static {
        let started = self.put_on(source, options, tag);
        async move { started?.await.unwrap_or_else(|_| Err(stopped("Stopped"))) }
    }

    fn put_on(
        &self,
        source: PlaySource,
        options: PlayOptions,
        tag: u64,
    ) -> Result<oneshot::Receiver<Result<(), PlayerError>>, PlayerError> {
        if let Some(call) = &self.0.only {
            self.show(call, false)?;
        }
        let mut inner = self.lock();
        let versions = options.versions();
        let why = stopped("Something else came on");
        self.drop_session(&mut inner, Some(why), versions.is_ok());
        let versions = versions?;
        // The biggest one tells the shape, and the others are made from it.
        let size = |version: &Version| {
            u64::from(version.picture.width) * u64::from(version.picture.height)
        };
        let biggest = versions.iter().rev().max_by_key(|version| size(version));
        let fps = versions
            .iter()
            .map(|version| version.picture.fps)
            .fold(0.0, f64::max);
        let (started, wait) = oneshot::channel();
        let id = inner.new_id();
        let loudness = inner.loudness;
        let sounds = options
            .audio
            .clone()
            .unwrap_or_else(|| vec![SoundOptions::default()]);
        let sounds = sounds.into_iter().map(|options| Sound {
            options,
            encoder: None,
            loudness,
        });
        let subtitles = options.subtitles.iter().cloned().map(|options| Subtitles {
            options,
            cues: Vec::new(),
        });
        let picture = biggest.map(|version| Picture {
            fps,
            ..version.picture
        });
        let offered = versions.iter().map(|version| Offered {
            version: *version,
            encoder: None,
        });
        inner.session = Some(Session {
            id,
            tag,
            input: Input::default(),
            picture,
            versions: offered.collect(),
            sounds: sounds.collect(),
            subtitles: subtitles.collect(),
            options: options.clone(),
            shared: false,
            feeds: Vec::new(),
            size: None,
            tolerant: false,
            live: false,
            duration: None,
            paused: false,
            decoded: None,
            ready: None,
            playout: None,
            goal: None,
            shown: None,
            stills: Vec::new(),
            still_at: None,
            room: Arc::default(),
            tick_at: None,
            wake: Arc::default(),
            last_data: now(),
            playing_since: None,
            failures: 0,
            retry: None,
            started: Some(started),
        });
        self.set(&mut inner, PlayerState::Buffering);
        self.emit(PlayerEvent::SourceChange(Some(tag)));
        let me = self.clone();
        runtime().spawn(async move {
            let start = options.start;
            let prepared = prepare(source, &options, &versions).await;
            let mut inner = me.lock();
            // Unless something else came on, which the calls are for now.
            let Some(session) = inner.session(id) else {
                return;
            };
            match prepared {
                Ok((input, cues)) => {
                    session.input = input;
                    for (track, cues) in session.subtitles.iter_mut().zip(cues) {
                        track.cues = cues;
                    }
                    me.launch(&mut inner, start);
                }
                Err(error) => me.fail(&mut inner, error),
            }
        });
        runtime().spawn(self.clone().run(id));
        Ok(wait)
    }

    /// Ticks when it is time to.
    async fn run(self, id: u64) {
        loop {
            let (at, wake) = {
                let mut inner = self.lock();
                let Some(session) = inner.session(id) else {
                    return;
                };
                let is_still_due = session.still_at.is_some_and(|at| at <= now());
                if session.tick_at.is_some_and(|at| at <= now()) {
                    self.tick(&mut inner);
                }
                if is_still_due {
                    self.keep_still(&mut inner);
                }
                let Some(session) = inner.session(id) else {
                    return;
                };
                let next = session.tick_at.into_iter().chain(session.still_at);
                (next.reduce(f64::min), session.wake.clone())
            };
            let changed = wake.notified();
            match at {
                Some(at) => {
                    let wait = Duration::from_secs_f64((at - now()).max(0.0) / 1000.0);
                    let _ = tokio::time::timeout(wait, changed).await;
                }
                None => changed.await,
            }
        }
    }

    /// A live stream comes back at the present, anything else where it was.
    /// Fails with `not_pausable` if neither is possible.
    pub fn pause(&self) -> Result<(), PlayerError> {
        let mut inner = self.lock();
        let Some(session) = inner.session.as_mut().filter(|session| !session.paused) else {
            return Ok(());
        };
        if !session.can_pause() {
            let message = "This is live and can't be opened again later";
            return Err(PlayerError::new("not_pausable", message));
        }
        session.paused = true;
        if let Some(playout) = &mut session.playout {
            playout.hold("paused", now());
        }
        if session.live {
            self.kill(session);
        }
        // They are ahead already. It goes on with new ones, from a keyframe.
        session.stop_encoders();
        let feeds = session.feeds.iter_mut();
        for picture in feeds.flat_map(|feed| &mut feed.pictures) {
            picture.begun = false;
        }
        self.keep_still(&mut inner);
        self.set(&mut inner, PlayerState::Paused);
        Ok(())
    }

    pub fn resume(&self) {
        let mut inner = self.lock();
        let Some(session) = inner.session.as_mut().filter(|session| session.paused) else {
            return;
        };
        session.paused = false;
        session.last_data = now();
        self.set(&mut inner, PlayerState::Buffering);
        let Some(session) = inner.session.as_mut() else {
            return;
        };
        if session.decoded.is_some() {
            self.encode_watched(&mut inner);
            let playout = inner
                .session
                .as_mut()
                .and_then(|session| session.playout.as_mut());
            if let Some(playout) = playout {
                playout.release("paused");
            }
            self.tick(&mut inner);
        } else if let Some(playout) = &session.playout {
            let position = playout.position(now());
            self.launch(&mut inner, position);
        }
    }

    /// Right away. What comes back is done once the calls don't share it anymore.
    pub fn stop(&self) -> impl Future<Output = ()> + Send + 'static {
        let mut inner = self.lock();
        self.drop_session(&mut inner, Some(stopped("Stopped")), false);
        let calls = inner.attached.iter();
        let closings: Vec<_> = calls.filter_map(|own| own.call.closing()).collect();
        async move {
            join_all(closings).await;
        }
    }

    /// To a position in milliseconds. Only for files and recordings.
    pub fn seek(&self, position: f64) -> Result<(), PlayerError> {
        let mut inner = self.lock();
        let is_known = |session: &&mut Session| session.input.seekable && !session.live;
        let session = inner.session.as_mut().filter(is_known);
        let Some((session, duration)) = session.and_then(|own| own.duration.map(|d| (own, d)))
        else {
            let message = "This can only be played from start to end";
            return Err(PlayerError::new("not_seekable", message));
        };
        self.kill(session);
        session.retry = None;
        let to = if position.is_nan() { 0.0 } else { position }
            .max(0.0)
            .min(duration);
        session.goal = Some(to);
        let is_paused = session.paused;
        // Otherwise `set` tells the viewers.
        if is_paused || inner.state == PlayerState::Buffering {
            inner.send_state(None, |_| true);
        }
        if !is_paused {
            self.set(&mut inner, PlayerState::Buffering);
        }
        self.launch(&mut inner, to);
        self.emit(PlayerEvent::Seeked(to));
        Ok(())
    }

    /// Shows this broadcast in a call, from where it is now, instead of whatever
    /// the call was showing. Fails if the bot isn't in the call anymore.
    pub fn attach(&self, call: &Call) -> Result<(), PlayerError> {
        self.show(call, true)
    }

    /// Takes this out of a call, which the bot stays in. What comes back is done
    /// once it is gone.
    pub fn detach(&self, call: &Call) -> impl Future<Output = ()> + Send + 'static {
        self.release(call, None);
        let closing = call.closing();
        async move {
            if let Some(closing) = closing {
                closing.await;
            }
        }
    }

    fn show(&self, call: &Call, with_current: bool) -> Result<(), PlayerError> {
        let before = {
            let mut slot = call.slot();
            if slot.shows(self) {
                return Ok(());
            }
            if call.is_closed() {
                return Err(left());
            }
            // Whoever hears that theirs is over can't take the call back before
            // this is in it.
            if slot.taken {
                return Err(stopped("Something else came on"));
            }
            slot.taken = true;
            slot.source()
        };
        if let Some(before) = before {
            before.release(call, None);
        }
        // The call has this, so it may keep neither itself nor us.
        let (me, own) = (Arc::downgrade(&self.0), call.downgrade());
        let note = call.on_note(Arc::new(move |note| {
            if let (Some(me), Some(own)) = (me.upgrade(), own.upgrade()) {
                Playback(me).hear(&own, note);
            }
        }));
        {
            let mut inner = self.lock();
            inner.attached.push(Attached {
                call: call.clone(),
                paused: false,
                note,
            });
            let mut slot = call.slot();
            slot.source = Some(Arc::downgrade(&self.0));
            slot.taken = false;
            drop(slot);
            self.emit(PlayerEvent::Attached(call.clone()));
            if with_current && inner.session.as_ref().is_some_and(|session| session.shared) {
                self.offer(&mut inner, call);
            }
        }
        // It may have ended before there was anyone to tell.
        if call.is_closed() {
            self.release(call, Some(left()));
            return Err(left());
        }
        Ok(())
    }

    fn hear(&self, call: &Call, note: Note) {
        let mut inner = self.lock();
        let is_for_one = !self.is_broadcast();
        match note {
            // Live streams go on without us, a film waits.
            Note::Reconnecting if is_for_one => {
                let Some(session) = inner.session.as_mut().filter(|session| !session.live) else {
                    return;
                };
                let Some(playout) = &mut session.playout else {
                    return;
                };
                playout.hold("offline", now());
                self.tell(&mut inner);
            }
            Note::Reconnecting => {}
            Note::Reconnected => {
                let session = inner.session.as_mut();
                if let Some(playout) = session.and_then(|session| session.playout.as_mut()) {
                    playout.release("offline");
                }
                self.tick(&mut inner);
            }
            Note::Closed => {
                drop(inner);
                self.release(call, Some(left()));
            }
            Note::Viewer {
                from,
                topic,
                message,
            } => {
                let duration = inner.session.as_ref().and_then(|own| own.duration);
                let mut feeds = inner
                    .session
                    .iter_mut()
                    .flat_map(|session| &mut session.feeds);
                if let Some(feed) = feeds.find(|feed| feed.call == *call) {
                    let duration = duration.unwrap_or(f64::INFINITY);
                    let message = message.as_ref();
                    if topic != CONTROL_TOPIC {
                        feed.sender.receive(&from, topic, message);
                    } else if let Some(mut press) =
                        message.and_then(|message| feed.sender.press(&from, message))
                    {
                        press.position = press.position.map(|to| to.min(duration));
                        self.emit(PlayerEvent::Control(call.clone(), from.clone(), press));
                    }
                }
                if topic == ASK_TOPIC {
                    inner.send_state(Some(&from), |feed| feed.call == *call);
                }
            }
            Note::Left(did) => {
                let mut feeds = inner
                    .session
                    .iter_mut()
                    .flat_map(|session| &mut session.feeds);
                if let Some(feed) = feeds.find(|feed| feed.call == *call) {
                    feed.sender.left(&did);
                }
            }
        }
    }

    fn release(&self, call: &Call, error: Option<PlayerError>) {
        let mut inner = self.lock();
        let Some(at) = inner.attached.iter().position(|own| own.call == *call) else {
            return;
        };
        call.off_note(inner.attached.remove(at).note);
        {
            let mut slot = call.slot();
            if slot.shows(self) {
                slot.source = None;
            }
        }
        if self.is_broadcast() {
            let session = inner.session.as_mut();
            let feed = session.and_then(|session| {
                let at = session.feeds.iter().position(|feed| feed.call == *call)?;
                Some(session.feeds.remove(at))
            });
            if let Some(feed) = feed {
                unshare(feed);
                self.encode_watched(&mut inner);
                self.begin(&mut inner);
            }
        } else {
            // What only this call could show has no use without it.
            let why = error.clone();
            let why = why.unwrap_or_else(|| stopped("Something else came on"));
            self.drop_session(&mut inner, Some(why), false);
        }
        self.emit(PlayerEvent::Detached(call.clone(), error));
    }

    /// For one call of several. The others don't notice.
    fn pause_in(&self, call: &Call, paused: bool) {
        let mut inner = self.lock();
        let mut all = inner.attached.iter_mut();
        let Some(attached) = all.find(|own| own.call == *call && own.paused != paused) else {
            return;
        };
        attached.paused = paused;
        let mut feeds = inner
            .session
            .iter_mut()
            .flat_map(|session| &mut session.feeds);
        if let Some(feed) = feeds.find(|feed| feed.call == *call) {
            feed.paused = paused;
            // It goes on with what is on by then, which needs a keyframe.
            for picture in &mut feed.pictures {
                picture.begun = false;
            }
        }
        self.encode_watched(&mut inner);
        inner.send_state(None, |feed| feed.call == *call);
    }

    fn state_in(&self, call: &Call) -> PlayerState {
        let inner = self.lock();
        let mut all = inner.attached.iter();
        let is_paused = all.any(|own| own.call == *call && own.paused);
        if is_paused && inner.state != PlayerState::Idle {
            PlayerState::Paused
        } else {
            inner.state
        }
    }

    /// Opens the source, for the first time or again.
    fn launch(&self, inner: &mut Inner, start: f64) {
        let _inside = runtime().enter();
        let id = inner.new_id();
        let Some(session) = &mut inner.session else {
            return;
        };
        session.retry = None;
        session.stop_encoders();
        session.shown = None;
        let mut inside = Vec::new();
        for (i, track) in session.subtitles.iter_mut().enumerate() {
            if let (Some(index), None) = (track.options.index, &track.options.source) {
                track.cues.clear();
                inside.push((i, index));
            }
        }
        let from = if session.live { 0.0 } else { start };
        let decoding = Decoding {
            input: session.input.args(from, session.tolerant),
            picture: session.picture,
            sounds: session
                .sounds
                .iter()
                .map(|sound| sound.options.index)
                .collect(),
            subtitles: inside.iter().map(|(_, index)| *index).collect(),
            any_input: session.input.any_input,
            stream: session.input.stream.take(),
            ffmpeg: session.options.ffmpeg.clone(),
            env: session.input.env.clone(),
        };
        let (decoder, outputs) = match ffmpeg::decode(decoding) {
            Ok(running) => running,
            Err(error) => return self.fail(inner, error),
        };
        session.decoded = Some((id, decoder.clone()));
        session.last_data = now();
        let inside = inside.into_iter().map(|(i, _)| i).collect();
        tokio::spawn(self.clone().open(id, decoder, outputs, inside, start));
        tokio::spawn(self.clone().watch(id));
    }

    async fn open(
        self,
        id: u64,
        decoder: Arc<Decoder>,
        outputs: Outputs,
        inside: Vec<usize>,
        start: f64,
    ) {
        let duration = decoder.until(|found| found.duration).await.flatten();
        let mut inner = self.lock();
        let is_for_one = !self.is_broadcast();
        let is_away = is_for_one && inner.attached.iter().any(|own| !own.call.is_connected());
        let Some(session) = inner.decoding(id) else {
            return;
        };
        session.duration = duration;
        let is_live = session.input.remote && duration.is_none();
        session.live = session.options.live.unwrap_or(is_live);
        let mut lengths: Vec<f64> = session.picture.iter().map(|own| 1000.0 / own.fps).collect();
        lengths.extend(session.sounds.iter().map(|_| opus::PACKET_MS as f64));
        let bulky = session.picture.map(|_| 0);
        let mut playout = Playout::new(start, session.live, &lengths, bulky);
        playout.hold("outputs", now());
        if session.paused {
            playout.hold("paused", now());
        }
        if is_away && !session.live {
            playout.hold("offline", now());
        }
        session.playout = Some(playout);
        session.goal = None;

        let has_picture = outputs.pictures.is_some();
        let (tell, size) = watch::channel((!has_picture).then_some(None));
        if let Some(output) = outputs.pictures {
            let (me, size) = (self.clone(), size.clone());
            tokio::spawn(async move {
                let Some((pictures, found)) = RawPictures::open(output).await else {
                    tell.send_replace(Some(None));
                    return me.finish(id, 0);
                };
                tell.send_replace(Some(Some(found)));
                me.read(id, 0, Frames::Pictures(pictures), start, size)
                    .await;
            });
        }
        for (i, output) in outputs.sounds.into_iter().enumerate() {
            let track = session.track_of_sound(i);
            let frames = Frames::Sound(Samples::new(output));
            tokio::spawn(self.clone().read(id, track, frames, start, size.clone()));
        }
        for (track, output) in inside.into_iter().zip(outputs.subtitles) {
            tokio::spawn(
                self.clone()
                    .read_subtitles(id, track, Cues::new(output), start),
            );
        }
    }

    async fn read_subtitles(
        self,
        id: u64,
        track: usize,
        mut cues: Cues<crate::pipes::Output>,
        start: f64,
    ) {
        while let Some(more) = cues.next().await {
            let mut inner = self.lock();
            let Some(session) = inner.decoding(id) else {
                return;
            };
            let position = session
                .playout
                .as_ref()
                .map_or(0.0, |own| own.position(now()));
            let cues = &mut session.subtitles[track].cues;
            cues.retain(|cue| cue.end > position);
            cues.extend(more.into_iter().map(|cue| Cue {
                start: start + cue.start,
                end: start + cue.end,
                ..cue
            }));
        }
    }

    async fn read(self, id: u64, track: usize, mut frames: Frames, start: f64, size: Size) {
        let mut is_first = true;
        while let Some((data, time)) = frames.next().await {
            let room = {
                let mut inner = self.lock();
                let Some(session) = inner.decoding(id) else {
                    return;
                };
                let Some(playout) = &mut session.playout else {
                    return;
                };
                session.last_data = now();
                let item = Item {
                    data: Arc::new(data),
                    time: start + time,
                };
                let is_picture = matches!(frames, Frames::Pictures(_));
                if playout.push(track, item.clone()) && is_picture {
                    let encoders = session.versions.iter_mut();
                    for encoder in encoders.filter_map(|offered| offered.encoder.as_mut()) {
                        encoder.feed(&item);
                    }
                }
                if std::mem::take(&mut is_first) {
                    tokio::spawn(self.clone().share(id, size.clone()));
                }
                let (is_running, room) = (playout.running(), session.room.clone());
                if !is_running {
                    self.tick(&mut inner);
                }
                room
            };
            loop {
                let mut changed = std::pin::pin!(room.notified());
                // From here on, so that none goes by while looking.
                changed.as_mut().enable();
                {
                    let mut inner = self.lock();
                    let Some(session) = inner.decoding(id) else {
                        return;
                    };
                    let Some(playout) = &session.playout else {
                        return;
                    };
                    if playout.has_room(track, now()) {
                        break;
                    }
                    // ffmpeg gets to the first picture only if we go on with the sound.
                    let is_early = !session.shared && session.picture.is_some();
                    if is_early && playout.queued(0).next().is_none() {
                        if !playout.is_alone(track, now()) {
                            break;
                        }
                        return self
                            .fail(&mut inner, PlayerError::new("source_failed", NO_PICTURE));
                    }
                }
                changed.await;
            }
        }
        self.finish(id, track);
    }

    fn finish(&self, id: u64, track: usize) {
        let mut inner = self.lock();
        let playout = inner
            .decoding(id)
            .and_then(|session| session.playout.as_mut());
        if let Some(playout) = playout {
            playout.finish(track);
            self.tick(&mut inner);
        }
    }

    /// Offers what the source has in the calls, once we know that it does.
    async fn share(self, id: u64, mut size: Size) {
        {
            let mut inner = self.lock();
            // After a seek there may be no picture left to come, but there is still sound.
            if inner.decoding(id).is_some() {
                self.begin(&mut inner);
            }
        }
        let Ok(size) = size
            .wait_for(Option::is_some)
            .await
            .map(|size| size.clone().flatten())
        else {
            return;
        };
        let mut inner = self.lock();
        let Some(session) = inner.decoding(id) else {
            return;
        };
        if session.picture.is_some() && size.is_none() {
            // After a seek it goes on with the sound, but this can't even be offered.
            if !session.shared {
                self.fail(&mut inner, PlayerError::new("source_failed", NO_PICTURE));
            }
            return;
        }
        session.size = size;
        session.ready = Some(id);
        if !std::mem::replace(&mut session.shared, true) {
            let calls: Vec<_> = inner.attached.iter().map(|own| own.call.clone()).collect();
            for call in calls {
                self.offer(&mut inner, &call);
            }
        }
        self.encode_watched(&mut inner);
        self.begin(&mut inner);
    }

    /// The beginning waits until the first call can show it. Later ones join in.
    fn begin(&self, inner: &mut Inner) {
        let Some(session) = inner.session.as_mut().filter(|session| session.shared) else {
            return;
        };
        if session.feeds.is_empty() || session.feeds.iter().any(|feed| feed.sharing) {
            if let Some(playout) = &mut session.playout {
                playout.release("outputs");
            }
        }
        self.tick(inner);
    }

    fn offer(&self, inner: &mut Inner, call: &Call) {
        let id = inner.new_id();
        let mut all = inner.attached.iter();
        let paused = all.any(|own| own.call == *call && own.paused);
        let Some(session) = &mut inner.session else {
            return;
        };
        if session.feeds.iter().any(|feed| feed.call == *call) {
            return;
        }
        // At first nothing tells yet which ones are needed, and all are.
        let is_late = session
            .versions
            .iter()
            .any(|offered| offered.encoder.is_some());
        let pictures = session.versions.iter().map(|_| FeedPicture {
            watched: (!is_late).then_some(true),
            ..Default::default()
        });
        session.feeds.push(Feed {
            id,
            call: call.clone(),
            sender: StreamSender::new(call.clone()),
            pictures: pictures.collect(),
            sounds: session.sounds.iter().map(|_| None).collect(),
            sharing: false,
            watching: false,
            paused,
            still: None,
        });
        let (me, call, closing) = (self.clone(), call.clone(), call.closing());
        runtime().spawn(async move {
            if let Some(closing) = closing {
                closing.await;
            }
            let Err(problem) = me.publish(id, &call).await else {
                return;
            };
            let mut inner = me.lock();
            if inner.feed(id).is_none() {
                return;
            }
            let why = PlayerError::new("left", problem);
            if me.is_broadcast() {
                drop(inner);
                me.release(&call, Some(why));
            } else {
                me.fail(&mut inner, why);
            }
        });
    }

    async fn publish(&self, id: u64, call: &Call) -> Result<(), String> {
        let (pictures, sounds) = {
            let mut inner = self.lock();
            let Some(session) = &mut inner.session else {
                return Ok(());
            };
            let Some(feed) = session.feeds.iter().find(|feed| feed.id == id) else {
                return Ok(());
            };
            let size = session.size.as_ref();
            let pictures = session
                .versions
                .iter()
                .enumerate()
                .filter_map(|(i, offered)| {
                    let version = fitted(offered.version, size?);
                    Some((feed.sender.track_name(&format!("v{}", i + 1)), version))
                });
            let sounds =
                (0..session.sounds.len()).map(|i| feed.sender.track_name(&format!("a{}", i + 1)));
            (pictures.collect::<Vec<_>>(), sounds.collect::<Vec<_>>())
        };
        let publishing = pictures.iter().enumerate().map(|(i, (name, version))| {
            let me = self.clone();
            let options = TrackOptions {
                name: name.clone(),
                codec: version.codec,
                width: version.picture.width,
                height: version.picture.height,
                bitrate: version.bitrate,
            };
            let events = TrackEvents {
                on_watched: Some(Box::new(move |watched| me.watched(id, i, watched))),
                on_keyframe_needed: None,
            };
            async move {
                let output = call.publish(options, events).await?;
                self.keep(id, output, |feed| &mut feed.pictures[i].output);
                Ok::<_, String>(())
            }
        });
        let sounding = sounds.iter().enumerate().map(|(i, name)| {
            let options = TrackOptions {
                name: name.clone(),
                codec: Codec::Opus,
                width: 0,
                height: 0,
                bitrate: SOUND_BITRATE as u32,
            };
            async move {
                let output = call.publish(options, TrackEvents::default()).await?;
                self.keep(id, output, |feed| &mut feed.sounds[i]);
                Ok::<_, String>(())
            }
        });
        let (seen, heard) = tokio::join!(join_all(publishing), join_all(sounding));
        for result in seen.into_iter().chain(heard) {
            result?;
        }

        let mut inner = self.lock();
        let Some(session) = &mut inner.session else {
            return Ok(());
        };
        let offer = manifest(session, &pictures, &sounds);
        let count = session.subtitles.len();
        let Some(feed) = session.feeds.iter_mut().find(|feed| feed.id == id) else {
            return Ok(());
        };
        feed.sender.start(offer, count);
        feed.sharing = true;
        if feed.sender.has_controls() {
            tokio::spawn(self.clone().repeat_state(id));
        }
        let me = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(WORD).await;
            let mut inner = me.lock();
            let Some(feed) = inner.feed(id) else { return };
            for picture in &mut feed.pictures {
                picture.watched.get_or_insert(true);
            }
            me.encode_watched(&mut inner);
        });
        self.encode_watched(&mut inner);
        // It may have moved on to another part of the source meanwhile.
        self.begin(&mut inner);
        Ok(())
    }

    /// Viewers hear where it is from time to time, even if nothing changes.
    async fn repeat_state(self, feed: u64) {
        loop {
            {
                let mut inner = self.lock();
                if inner.feed(feed).is_none() {
                    return;
                }
                inner.send_state(None, |own| own.id == feed);
            }
            tokio::time::sleep(STATE_EVERY).await;
        }
    }

    /// Unless it was taken out in the meantime.
    fn keep(&self, id: u64, output: Output, place: impl Fn(&mut Feed) -> &mut Option<Output>) {
        match self.lock().feed(id) {
            Some(feed) => *place(feed) = Some(output),
            None => drop(output.close()),
        }
    }

    fn watched(&self, id: u64, version: usize, watched: bool) {
        let mut inner = self.lock();
        let Some(feed) = inner.feed(id) else { return };
        let picture = &mut feed.pictures[version];
        // Until it is there, this is only a guess.
        if watched && picture.output.is_none() {
            return;
        }
        if !watched {
            picture.begun = false;
        }
        picture.watched = Some(watched);
        let mut all = feed.pictures.iter();
        let watching = all.any(|own| own.output.is_some() && own.watched == Some(true));
        if watching != std::mem::replace(&mut feed.watching, watching) {
            self.emit(PlayerEvent::Viewers(feed.call.clone(), watching));
        }
        self.encode_watched(&mut inner);
    }

    /// Encodes what somebody watches in any of the calls, and nothing else.
    fn encode_watched(&self, inner: &mut Inner) {
        if inner.session.as_ref().is_some_and(|session| session.paused) {
            return self.keep_still(inner);
        }
        let _inside = runtime().enter();
        let Inner {
            session: Some(session),
            last_id,
            ..
        } = inner
        else {
            return;
        };
        let (Some((decoded, _)), Some(size)) = (&session.decoded, session.size.clone()) else {
            return;
        };
        // After a seek, what is there until the first picture is from before.
        if session.ready != Some(*decoded) {
            return;
        }
        let Some(playout) = &session.playout else {
            return;
        };
        let mut problem = None;
        for (i, offered) in session.versions.iter_mut().enumerate() {
            let is_on = offered.encoder.is_some();
            let mut feeds = session.feeds.iter().filter(|feed| !feed.paused);
            if !feeds.any(|feed| feed.pictures[i].watched.unwrap_or(is_on)) {
                offered.encoder = None;
                continue;
            }
            if is_on {
                continue;
            }
            for feed in &mut session.feeds {
                feed.pictures[i].begun = false;
            }
            *last_id += 1;
            let version = fitted(offered.version, &size);
            match self.encoder(
                (session.id, None),
                *last_id,
                i,
                version,
                &size,
                &session.options,
            ) {
                Ok(mut encoder) => {
                    playout.queued(0).for_each(|item| encoder.feed(item));
                    offered.encoder = Some(encoder);
                }
                Err(error) => problem = Some(error),
            }
        }
        match problem {
            Some(error) => self.fail(inner, error),
            None => self.keep_still(inner),
        }
    }

    /// Sends paused calls the picture they stand at, until they have a new one.
    fn keep_still(&self, inner: &mut Inner) {
        let _inside = runtime().enter();
        let Inner {
            session: Some(session),
            last_id,
            ..
        } = inner
        else {
            return;
        };
        session.still_at = None;
        let Some(size) = session.size.clone() else {
            return;
        };
        let decoded = session.decoded.as_ref().map(|(id, _)| *id);
        let next = session
            .playout
            .as_ref()
            .filter(|_| decoded.is_some() && session.ready == decoded)
            .and_then(|playout| playout.queued(0).next());
        let shown = session
            .shown
            .clone()
            .or_else(|| next.map(|item| item.data.clone()));
        let mut stills = std::mem::take(&mut session.stills);
        for feed in &mut session.feeds {
            if !session.paused && !feed.paused {
                let mut all = feed.pictures.iter();
                if all.all(|own| own.begun || own.watched != Some(true)) {
                    feed.still = None;
                }
                continue;
            }
            let Some(shown) = &shown else { continue };
            let is_shown = |still: &&Still| Arc::ptr_eq(&still.picture, shown);
            let own = stills.iter().find(|still| feed.still == Some(still.id));
            // Jumping moves those that are paused together, but not a call of its own.
            if own.is_some_and(|own| feed.paused || is_shown(&own)) {
                continue;
            }
            let known = stills.iter().find(is_shown).map(|still| still.id);
            feed.still = known.or_else(|| {
                *last_id += 1;
                stills.push(Still {
                    id: *last_id,
                    picture: shown.clone(),
                    encoders: session.versions.iter().map(|_| None).collect(),
                    count: 0,
                });
                Some(*last_id)
            });
        }
        let feeds = &session.feeds;
        stills.retain(|still| feeds.iter().any(|feed| feed.still == Some(still.id)));
        for still in &mut stills {
            let mut last_at = f64::NEG_INFINITY;
            for (i, offered) in session.versions.iter().enumerate() {
                let needs = |feed: &&Feed| feed.needs_still(still.id, i, session.paused);
                let mut is_needed = false;
                for feed in feeds.iter().filter(needs) {
                    is_needed = true;
                    last_at = last_at.max(feed.pictures[i].last_at);
                }
                if !is_needed {
                    still.encoders[i] = None;
                } else if still.encoders[i].is_none() {
                    *last_id += 1;
                    let mut version = fitted(offered.version, &size);
                    version.picture.fps = 1000.0 / STILL;
                    let of = (session.id, Some(still.id));
                    // Without it, what is on the screen already stays there.
                    still.encoders[i] = self
                        .encoder(of, *last_id, i, version, &size, &session.options)
                        .ok();
                }
            }
            still.repeat((now() - STILL_EARLY).max(last_at + 1.0));
        }
        if !stills.is_empty() {
            session.still_at = Some(now() + STILL);
            session.wake.notify_one();
        }
        session.stills = stills;
    }

    fn encoder(
        &self,
        // Of a session, and maybe for a picture that stands still.
        (session, still): (u64, Option<u64>),
        id: u64,
        version: usize,
        made: Version,
        size: &RawSize,
        options: &PlayOptions,
    ) -> Result<Encoder, PlayerError> {
        let (running, mut pipe, frames) = ffmpeg::encode(&made, options.ffmpeg.as_deref())?.split();
        let (input, mut pictures) = mpsc::unbounded_channel::<Arc<Vec<u8>>>();
        let (stop, stopped) = oneshot::channel::<()>();
        let waiting = Arc::new(AtomicUsize::new(0));
        let (left, header) = (waiting.clone(), size.header.clone());
        tokio::spawn(async move {
            let mut is_fine = ffmpeg::write_all(&mut pipe, &header).await;
            while let Some(picture) = pictures.recv().await {
                is_fine = is_fine && ffmpeg::write_all(&mut pipe, &picture).await;
                left.fetch_sub(1, Ordering::Relaxed);
            }
        });
        let me = self.clone();
        tokio::spawn(async move {
            let reason = tokio::select! {
                reason = running.why() => reason,
                _ = stopped => return,
            };
            let mut inner = me.lock();
            if still.is_none() && inner.session(session).is_some() {
                let message = format!("The {} picture can't be made: {reason}", made.codec.name());
                me.fail(&mut inner, PlayerError::new("source_failed", message));
            }
        });
        tokio::spawn(self.clone().collect((session, still), id, version, frames));
        Ok(Encoder {
            id,
            input,
            waiting,
            each: 1000.0 / made.picture.fps,
            next: f64::NEG_INFINITY,
            fed: VecDeque::new(),
            ready: VecDeque::new(),
            due: VecDeque::new(),
            _stop: stop,
        })
    }

    async fn collect(
        self,
        (session, still): (u64, Option<u64>),
        id: u64,
        version: usize,
        mut frames: EncodedFrames,
    ) {
        while let Some(data) = frames.next().await {
            let mut inner = self.lock();
            let Some(session) = inner.session(session) else {
                return;
            };
            let encoder = match still {
                Some(still) => {
                    let mut all = session.stills.iter_mut();
                    let own = all.find(|own| own.id == still);
                    own.and_then(|own| own.encoders[version].as_mut())
                }
                None => {
                    let offered = session.versions.get_mut(version);
                    offered.and_then(|offered| offered.encoder.as_mut())
                }
            };
            let Some(encoder) = encoder.filter(|encoder| encoder.id == id) else {
                return;
            };
            if let Some(time) = encoder.fed.pop_front() {
                encoder.ready.push_back((data, time));
            }
            match still {
                Some(still) => session.send_stills(still, version),
                None => session.send_pictures(version),
            }
        }
    }

    fn tick(&self, inner: &mut Inner) {
        let loudness = inner.loudness;
        let Some(session) = &mut inner.session else {
            return;
        };
        session.tick_at = None;
        let (Some((id, _)), Some(playout)) = (&session.decoded, &mut session.playout) else {
            return;
        };
        let id = *id;
        let mut due = Vec::new();
        let next = playout.tick(now(), &mut due);
        let position = playout.position(now());
        session.room.notify_waiters();
        for due in due {
            if session.picture.is_some() && due.track == 0 {
                session.shown = Some(due.item.data.clone());
                for version in 0..session.versions.len() {
                    if let Some(encoder) = &mut session.versions[version].encoder {
                        encoder.due.push_back((due.item.time, due.at));
                        session.send_pictures(version);
                    }
                }
            } else {
                let index = due.track - session.track_of_sound(0);
                session.send_sound(index, &due.item.data, due.at, loudness);
            }
        }
        if next == Tick::Ended {
            runtime().spawn(self.clone().finished(id));
            return;
        }
        let subtitles = &session.subtitles;
        for feed in session.feeds.iter_mut().filter(|feed| !feed.paused) {
            feed.sender
                .show_text(|i| text_at(&subtitles[i].cues, position));
        }
        if let Tick::In(ms) = next {
            session.tick_at = Some(now() + ms);
            session.wake.notify_one();
        }
        self.tell(inner);
    }

    /// ffmpeg is through, one way or another.
    async fn finished(self, id: u64) {
        let Some(decoder) = self
            .lock()
            .decoding(id)
            .and_then(|session| session.decoded.clone())
        else {
            return;
        };
        let exited = decoder.1.until(|found| found.exited.clone()).await;
        let problem = exited.unwrap_or_else(|| Some("it was stopped".into()));
        let found = decoder.1.found.borrow().clone();
        let Some((retry, wait, at)) = self.go_on(id, problem, &found) else {
            return;
        };
        tokio::time::sleep(wait).await;
        let mut inner = self.lock();
        let Some(session) = &mut inner.session else {
            return;
        };
        // While paused, `resume` does it.
        if session.retry == Some(retry) && !session.paused {
            self.launch(&mut inner, at);
        }
    }

    /// What to do after ffmpeg stopped. If that is to wait and open the source
    /// again, how long, from where, and what to know this by.
    fn go_on(
        &self,
        id: u64,
        problem: Option<String>,
        found: &Found,
    ) -> Option<(u64, Duration, f64)> {
        let mut inner = self.lock();
        let retry = inner.new_id();
        let session = inner.decoding(id)?;
        session.decoded = None;
        let at = session
            .playout
            .as_ref()
            .map_or(0.0, |own| own.position(now()));

        if let (Some(problem), None) = (&problem, session.playing_since) {
            let has_sounds = !session.sounds.is_empty();
            let no_picture = session.picture.is_some() && !found.video;
            // Those that someone chose have to be there.
            let no_sound = has_sounds && !found.audio && session.options.audio.is_none();
            let is_less = (no_picture && has_sounds && !no_sound)
                || (no_sound && session.picture.is_some() && found.video);
            let is_picky = !session.tolerant && is_picky(problem);
            let is_stream = !session.input.seekable && !session.input.any_input;
            if (is_less && !is_stream) || (is_picky && session.input.remote) {
                if is_less && no_picture {
                    session.picture = None;
                    session.versions.clear();
                }
                if is_less && no_sound {
                    session.sounds.clear();
                }
                session.tolerant |= is_picky;
                self.launch(&mut inner, at);
                return None;
            }
        }
        if problem.is_none() && !session.live {
            self.drop_session(&mut inner, None, false);
            self.emit(PlayerEvent::Ended);
            return None;
        }
        let problem = problem.unwrap_or_else(|| "the stream ended".into());
        let has_played = session.playing_since.is_some();
        if !session.input.remote || !has_played || session.failures >= MAX_RETRIES {
            let message = format!("This can't be played: {problem}");
            self.fail(&mut inner, PlayerError::new("source_failed", message));
            return None;
        }
        let wait = Duration::from_millis(RETRY[session.failures.min(RETRY.len() - 1)]);
        session.failures += 1;
        session.retry = Some(retry);
        self.set(&mut inner, PlayerState::Buffering);
        Some((retry, wait, at))
    }

    /// Some servers just stop talking, and ffmpeg waits for them.
    async fn watch(self, id: u64) {
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            let mut inner = self.lock();
            let Some(session) = inner.decoding(id) else {
                return;
            };
            let now = now();
            let playout = session.playout.as_ref();
            let is_steady = session
                .playing_since
                .is_some_and(|since| now - since > STEADY);
            if is_steady && playout.is_some_and(Playout::running) {
                session.failures = 0;
            }
            let is_starved = playout.map_or(!session.paused, Playout::starved);
            if session.input.remote && is_starved && now - session.last_data > SILENCE {
                if let Some((_, decoder)) = &session.decoded {
                    decoder.kill("the server stopped answering");
                }
            }
        }
    }

    fn kill(&self, session: &mut Session) {
        if let Some((_, decoder)) = session.decoded.take() {
            decoder.kill("it was stopped");
        }
        session.stop_encoders();
        session.tick_at = None;
        if let Some(playout) = &mut session.playout {
            playout.hold("gone", now());
        }
        session.room.notify_waiters();
    }

    fn fail(&self, inner: &mut Inner, error: PlayerError) {
        let Some(session) = &inner.session else {
            return;
        };
        let was_started = session.started.is_none();
        self.drop_session(inner, Some(error.clone()), false);
        if was_started {
            self.emit(PlayerEvent::Error(error));
        }
    }

    fn drop_session(&self, inner: &mut Inner, why: Option<PlayerError>, is_replaced: bool) {
        let Some(mut session) = inner.session.take() else {
            return;
        };
        self.kill(&mut session);
        session.wake.notify_one();
        session.feeds.drain(..).for_each(unshare);
        self.set(inner, PlayerState::Idle);
        if let Some(started) = session.started.take() {
            // Too short to ever play is still played.
            let _ = started.send(why.map_or(Ok(()), Err));
        }
        if !is_replaced {
            self.emit(PlayerEvent::SourceChange(None));
        }
    }

    fn tell(&self, inner: &mut Inner) {
        let Some(session) = inner.session.as_mut().filter(|session| !session.paused) else {
            return;
        };
        if !session.playout.as_ref().is_some_and(Playout::running) {
            return self.set(inner, PlayerState::Buffering);
        }
        if inner.state == PlayerState::Playing {
            return;
        }
        session.playing_since = Some(now());
        if let Some(started) = session.started.take() {
            let _ = started.send(Ok(()));
        }
        self.set(inner, PlayerState::Playing);
    }

    fn set(&self, inner: &mut Inner, state: PlayerState) {
        if inner.state != state {
            inner.state = state;
            if state != PlayerState::Idle {
                inner.send_state(None, |_| true);
                self.emit(PlayerEvent::State(state));
            }
        }
    }
}

fn unshare(feed: Feed) {
    feed.sender.end();
    let pictures = feed
        .pictures
        .into_iter()
        .filter_map(|picture| picture.output);
    let outputs = pictures.chain(feed.sounds.into_iter().flatten());
    let closing: Vec<_> = outputs.map(|output| output.close()).collect();
    let mut slot = feed.call.slot();
    let before = slot.closing.take();
    let all = async move {
        if let Some(before) = before {
            before.await;
        }
        join_all(closing).await;
    };
    slot.closing = Some(all.boxed().shared());
}

fn manifest(session: &Session, pictures: &[(String, Version)], sounds: &[String]) -> Value {
    let word = |own: &Option<String>, usual: &str| own.clone().unwrap_or_else(|| usual.into());
    let video = pictures.iter().map(|(track, version)| {
        json!({
            "track": track,
            "mime": mime(version.codec),
            "width": version.picture.width,
            "height": version.picture.height,
            "fps": version.picture.fps,
            "bitrate": version.bitrate,
        })
    });
    let audio = session
        .sounds
        .iter()
        .zip(sounds)
        .map(|(Sound { options, .. }, track)| {
            json!({
                "track": track,
                "language": word(&options.language, "und"),
                "label": word(&options.label, ""),
                "kind": word(&options.kind, "main"),
            })
        });
    let subtitles = session
        .subtitles
        .iter()
        .enumerate()
        .map(|(i, Subtitles { options, .. })| {
            json!({
                "id": format!("s{}", i + 1),
                "language": word(&options.language, "und"),
                "label": word(&options.label, ""),
                "kind": word(&options.kind, "subtitles"),
            })
        });
    let mut offer = json!({
        "video": video.collect::<Vec<_>>(),
        "audio": audio.collect::<Vec<_>>(),
        "subtitles": subtitles.collect::<Vec<_>>(),
    });
    if session.live {
        offer["live"] = true.into();
        if let Some(minutes) = session.options.rewind {
            offer["rewind"] = minutes.into();
        }
    }
    let can = |control: &&&str| match **control {
        "pause" => session.can_pause(),
        "seek" => session.can_seek(),
        _ => true,
    };
    let is_wanted = |control: &&&str| session.options.controls.iter().any(|own| own == **control);
    let controls: Vec<_> = CONTROLS.iter().filter(is_wanted).filter(can).collect();
    if !controls.is_empty() {
        offer["controls"] = json!(controls);
    }
    offer
}

/// Everything that can be known to be wrong before opening the source, and the
/// subtitles that don't come out of it.
async fn prepare(
    source: PlaySource,
    options: &PlayOptions,
    versions: &[Version],
) -> Result<(Input, Vec<Vec<Cue>>), PlayerError> {
    let sounds = options.audio.as_ref().map_or(1, Vec::len);
    let subtitles = &options.subtitles;
    if versions.len() > MAX_PICTURES || sounds > MAX_SOUNDS || subtitles.len() > MAX_SUBTITLES {
        let most = format!(
            "{MAX_PICTURES} pictures, {MAX_SOUNDS} sound tracks and {MAX_SUBTITLES} subtitles"
        );
        return Err(PlayerError::new(
            "too_many_tracks",
            format!("A stream can have {most}"),
        ));
    }
    let rules = options.source();
    let input = open_input(source, &rules).await?;
    if !versions.is_empty() {
        let args = ["-hide_banner", "-encoders"].map(String::from);
        let program = options.ffmpeg.as_deref().unwrap_or("ffmpeg");
        let (out, _) = ffmpeg::run_once(program, &args, &[]).await?;
        for codec in versions.iter().map(|version| version.codec) {
            let (name, encoder) = (codec.name(), encoder_name(codec));
            if !out.contains(&format!(" {encoder} ")) {
                let message = format!("{name} can't be made: this ffmpeg comes without {encoder}");
                return Err(PlayerError::new("encoder_missing", message));
            }
        }
    }
    let loading = subtitles.iter().map(|track| async {
        match (&track.source, track.text) {
            (Some(source), _) => subtitles::load(source.clone(), &rules).await,
            (None, Some(false)) => {
                let message = "These subtitles are pictures, not text";
                Err(PlayerError::new("subtitles_not_text", message))
            }
            _ => Ok(Vec::new()),
        }
    });
    let cues = join_all(loading)
        .await
        .into_iter()
        .collect::<Result<_, _>>()?;
    Ok((input, cues))
}

/// What is on in this call alone, also while it shows a broadcast.
impl Call {
    fn slot(&self) -> MutexGuard<'_, Slot> {
        self.slot_lock().lock().unwrap()
    }

    fn closing(&self) -> Option<Closing> {
        self.slot().closing.clone()
    }

    /// The player or broadcast that this call shows.
    pub fn showing(&self) -> Option<Playback> {
        self.slot().source()
    }

    /// `Paused` also if only this call is.
    pub fn player_state(&self) -> PlayerState {
        let source = self.showing();
        source.map_or(PlayerState::Idle, |source| source.state_in(self))
    }
    pub fn can_pause(&self) -> bool {
        self.showing()
            .is_some_and(|own| own.is_broadcast() || own.can_pause())
    }
    /// Not in a broadcast: everyone it goes to is at the same point.
    pub fn can_seek(&self) -> bool {
        self.showing()
            .is_some_and(|own| !own.is_broadcast() && own.can_seek())
    }

    /// This call alone. A broadcast goes on for the others.
    pub fn pause(&self) -> Result<(), PlayerError> {
        match self.showing() {
            Some(own) if own.is_broadcast() => own.pause_in(self, true),
            Some(own) => own.pause()?,
            None => {}
        }
        Ok(())
    }

    /// Back to where the broadcast is by now.
    pub fn resume(&self) {
        match self.showing() {
            Some(own) if own.is_broadcast() => own.pause_in(self, false),
            Some(own) => own.resume(),
            None => {}
        }
    }

    /// Fails with `shared` while this call shows a broadcast.
    pub fn seek(&self, position: f64) -> Result<(), PlayerError> {
        match self.showing() {
            Some(own) if own.is_broadcast() => Err(PlayerError::new(
                "shared",
                "One call of a broadcast can't be somewhere else. Seek the broadcast, for all its calls, or give this one its own player with call.play and where to start",
            )),
            Some(own) => own.seek(position),
            None => {
                let message = "This can only be played from start to end";
                Err(PlayerError::new("not_seekable", message))
            }
        }
    }

    /// Nothing is on here anymore. A broadcast goes on elsewhere, and the bot
    /// stays in the call.
    pub fn stop(&self) -> BoxFuture<'static, ()> {
        match self.showing() {
            Some(own) if own.is_broadcast() => own.detach(self).boxed(),
            Some(own) => own.stop().boxed(),
            None => async {}.boxed(),
        }
    }
}

#[cfg(test)]
#[path = "player_tests.rs"]
mod tests;
