//! What the libraries for Node and Python have in common: everything that
//! happens goes into one queue, which the program empties when it has time.
//! Nothing here ever waits for the program, or calls it with a lock held.

use std::collections::{HashMap, VecDeque};
use std::io;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};

use serde_json::{json, Value};
use tokio::io::{AsyncRead, ReadBuf};
use tokio::sync::{mpsc, oneshot};

use crate::call::{AskAccess, CallEvent, MediaFrame, OnEvent, TrackEvents};
use crate::error::PlayerError;
use crate::exchange::Member;
use crate::livekit::{Access, Refusal};
use crate::player::{OnPlayerEvent, PlayerEvent};

/// Something that happened to the thing that the program knows by this key.
pub struct HostEvent {
    pub key: u64,
    pub name: &'static str,
    /// A list. Calls in it are their keys.
    pub values: Value,
    /// For sound and pictures.
    pub data: Option<Vec<u8>>,
}

/// More sound and pictures than this waiting, and the program can't keep up.
const MAX_MEDIA: usize = 32 << 20;
/// What each of them takes besides its data, roughly.
const ABOUT: usize = 1024;

/// Each event with a number, which says which one is next.
#[derive(Default)]
struct Queue {
    media: VecDeque<(u64, HostEvent)>,
    /// How much memory those take.
    size: usize,
    others: VecDeque<(u64, HostEvent)>,
    count: u64,
    /// The program knows that there is something, until it has found nothing left.
    is_told: bool,
}

fn size_of(event: &HostEvent) -> usize {
    ABOUT + event.data.as_ref().map_or(0, Vec::len)
}

impl Queue {
    /// Without room, the oldest sound and pictures go, and nothing else ever does.
    fn push(&mut self, event: HostEvent) {
        self.count += 1;
        if event.data.is_none() {
            return self.others.push_back((self.count, event));
        }
        self.size += size_of(&event);
        self.media.push_back((self.count, event));
        while self.size > MAX_MEDIA {
            self.pop_media();
        }
    }

    fn pop_media(&mut self) -> Option<HostEvent> {
        let (_, event) = self.media.pop_front()?;
        self.size -= size_of(&event);
        Some(event)
    }

    fn pop(&mut self) -> Option<HostEvent> {
        let next = |events: &VecDeque<(u64, HostEvent)>| events.front().map(|(at, _)| *at);
        match (next(&self.media), next(&self.others)) {
            (Some(media), other) if other.is_none_or(|other| media < other) => self.pop_media(),
            _ => self.others.pop_front().map(|(_, event)| event),
        }
    }
}

type Answer = oneshot::Sender<Result<Access, Refusal>>;

pub struct Host {
    events: Mutex<Queue>,
    /// Says that there is something in the queue now.
    wake: Box<dyn Fn() + Send + Sync>,
    asked: Mutex<HashMap<u64, Answer>>,
    counter: AtomicU64,
}

fn why(error: &PlayerError) -> Value {
    json!({ "code": error.code, "message": error.message })
}

/// The way `CallMember` looks in `@slyng/bot`.
pub fn member_json(member: &Member) -> Value {
    json!({ "did": member.did, "hasKey": member.has_key, "ready": member.ready })
}

impl Host {
    /// `wake` may be called from any thread, and has to return at once.
    pub fn new(wake: impl Fn() + Send + Sync + 'static) -> Arc<Self> {
        Arc::new(Self {
            events: Mutex::default(),
            wake: Box::new(wake),
            asked: Mutex::default(),
            counter: AtomicU64::new(1),
        })
    }

    /// A key that nothing else here has.
    pub fn key(&self) -> u64 {
        self.counter.fetch_add(1, Ordering::Relaxed)
    }

    /// The next thing that happened, if any. Once there was something, this has to
    /// be called until there is nothing: only after that does `wake` come again.
    /// Whoever does something else in between has to come back by themselves.
    pub fn take(&self) -> Option<HostEvent> {
        let mut events = self.events.lock().unwrap();
        let event = events.pop();
        events.is_told = event.is_some();
        event
    }

    /// How many things happened that nobody took yet.
    pub fn waiting(&self) -> usize {
        let events = self.events.lock().unwrap();
        events.media.len() + events.others.len()
    }

    fn put(&self, key: u64, name: &'static str, values: Value, data: Option<Vec<u8>>) {
        let is_told = {
            let mut events = self.events.lock().unwrap();
            events.push(HostEvent {
                key,
                name,
                values,
                data,
            });
            std::mem::replace(&mut events.is_told, true)
        };
        if !is_told {
            (self.wake)();
        }
    }

    /// Something that the program waits for under this key is done.
    pub fn done(&self, key: u64) {
        self.put(key, "done", json!([]), None);
    }

    pub fn call_events(self: &Arc<Self>, key: u64) -> OnEvent {
        let host = self.clone();
        Arc::new(move |event| {
            let media = |name, frame: MediaFrame| {
                let about = json!({
                    "did": frame.did, "source": frame.source,
                    "time": frame.time, "keyframe": frame.keyframe,
                });
                (name, json!([about]), Some(frame.data))
            };
            let (name, values, data) = match event {
                CallEvent::Members(members) => {
                    let members = members.iter().map(member_json);
                    let members: Vec<_> = members.collect();
                    ("members", json!([members]), None)
                }
                CallEvent::Code(code) => ("code", json!([code]), None),
                CallEvent::Audio(frame) => media("audio", frame),
                CallEvent::Video(frame) => media("video", frame),
                CallEvent::Reconnecting(reason) => ("reconnecting", json!([reason]), None),
                CallEvent::Reconnected => ("reconnected", json!([]), None),
                CallEvent::Closed(reason) => ("closed", json!([reason]), None),
            };
            host.put(key, name, values, data);
        })
    }

    pub fn player_events(self: &Arc<Self>, key: u64) -> OnPlayerEvent {
        let host = self.clone();
        Arc::new(move |event| {
            let (name, values) = match event {
                PlayerEvent::State(state) => (state.name(), json!([])),
                PlayerEvent::Ended => ("ended", json!([])),
                PlayerEvent::Error(error) => ("error", json!([why(&error)])),
                PlayerEvent::Seeked(to) => ("seeked", json!([to])),
                PlayerEvent::SourceChange(tag) => ("sourceChange", json!([tag])),
                PlayerEvent::Attached(call) => ("attached", json!([call.key()])),
                PlayerEvent::Detached(call, error) => {
                    let error = error.as_ref().map(why);
                    ("detached", json!([call.key(), error]))
                }
                PlayerEvent::Viewers(call, watching) => ("viewers", json!([call.key(), watching])),
                PlayerEvent::Control(call, did, press) => {
                    let values = json!([call.key(), did, press.action, press.position]);
                    ("control", values)
                }
            };
            host.put(key, name, values, None);
        })
    }

    /// For a track of the program's own, which it knows by this key.
    pub fn track_events(self: &Arc<Self>, key: u64) -> TrackEvents {
        let (host, other) = (self.clone(), self.clone());
        TrackEvents {
            on_watched: Some(Box::new(move |watched| {
                host.put(key, "watched", json!([watched]), None);
            })),
            on_keyframe_needed: Some(Box::new(move || {
                other.put(key, "keyframeNeeded", json!([]), None);
            })),
        }
    }

    /// Asks the program for a way into a call, with an `access` event that has a
    /// number for the answer and our two keys.
    pub fn access(self: &Arc<Self>, key: u64) -> AskAccess {
        let host = self.clone();
        Arc::new(move |public_key, pq_key_hash| {
            let (answer, wait) = oneshot::channel();
            let id = host.key();
            host.asked.lock().unwrap().insert(id, answer);
            host.put(key, "access", json!([id, public_key, pq_key_hash]), None);
            Box::pin(async move {
                wait.await.unwrap_or_else(|_| {
                    Err(Refusal {
                        code: None,
                        message: "Nobody answered".into(),
                    })
                })
            })
        })
    }

    pub fn answer(&self, id: u64, answer: Result<Access, Refusal>) {
        if let Some(asked) = self.asked.lock().unwrap().remove(&id) {
            let _ = asked.send(answer);
        }
    }
}

/// Where the program puts the bytes of a file that it reads by itself.
pub struct Feeder(Mutex<Option<mpsc::Sender<io::Result<Vec<u8>>>>>);

impl Feeder {
    pub fn new() -> (Self, impl AsyncRead + Send + Unpin + 'static) {
        let (to, from) = mpsc::channel(4);
        let fed = Fed {
            from,
            held: Vec::new(),
            at: 0,
        };
        (Self(Mutex::new(Some(to))), fed)
    }

    /// Done when there is room for more. False if nobody reads it anymore.
    pub async fn feed(&self, data: Vec<u8>) -> bool {
        let to = self.0.lock().unwrap().clone();
        match to {
            Some(to) => to.send(Ok(data)).await.is_ok(),
            None => false,
        }
    }

    pub fn end(&self) {
        *self.0.lock().unwrap() = None;
    }
}

struct Fed {
    from: mpsc::Receiver<io::Result<Vec<u8>>>,
    held: Vec<u8>,
    at: usize,
}

impl AsyncRead for Fed {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context,
        buffer: &mut ReadBuf,
    ) -> Poll<io::Result<()>> {
        while self.at == self.held.len() {
            match std::task::ready!(self.from.poll_recv(cx)) {
                Some(data) => (self.held, self.at) = (data?, 0),
                None => return Poll::Ready(Ok(())),
            }
        }
        let size = buffer.remaining().min(self.held.len() - self.at);
        buffer.put_slice(&self.held[self.at..self.at + size]);
        self.at += size;
        Poll::Ready(Ok(()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    fn sound(time: f64) -> CallEvent {
        CallEvent::Audio(MediaFrame {
            did: "did:maren".into(),
            source: "microphone",
            data: vec![0; 1000],
            time,
            keyframe: false,
        })
    }

    #[test]
    fn leaves_out_the_oldest_media_and_nothing_else() {
        let host = Host::new(|| {});
        let on_event = host.call_events(7);
        let count = 100_000;
        for i in 0..count {
            if i % 1000 == 0 {
                on_event(CallEvent::Code(vec![i.to_string()]));
            }
            on_event(sound(f64::from(i)));
        }
        let (mut size, mut codes, mut times) = (0, Vec::new(), Vec::new());
        while let Some(event) = host.take() {
            match event.data {
                Some(data) => {
                    size += data.len();
                    times.push(event.values[0]["time"].as_f64().unwrap());
                }
                None => codes.push((
                    event.values[0][0].as_str().unwrap().parse().unwrap(),
                    times.len(),
                )),
            }
        }
        assert!(size > MAX_MEDIA / 4 && size <= MAX_MEDIA);
        // The newest ones, without a hole, and each code still before what came after it.
        let first = f64::from(count) - times.len() as f64;
        assert!(times
            .iter()
            .zip(0..)
            .all(|(time, i)| *time == first + f64::from(i)));
        assert_eq!(codes.len(), 100);
        assert!(codes
            .iter()
            .all(|(code, before): &(f64, usize)| *before as f64 == (code - first).max(0.0)));
        assert_eq!(host.waiting(), 0);
    }

    #[test]
    fn wakes_once_until_there_is_nothing_left() {
        let wakes = Arc::new(AtomicUsize::new(0));
        let count = wakes.clone();
        let host = Host::new(move || {
            count.fetch_add(1, Ordering::Relaxed);
        });
        host.done(1);
        host.done(2);
        assert_eq!(host.take().unwrap().key, 1);
        host.done(3);
        assert_eq!((host.take().unwrap().key, host.take().unwrap().key), (2, 3));
        assert_eq!(wakes.load(Ordering::Relaxed), 1);
        // It has everything, but wasn't told so yet, and may not ask again.
        host.done(4);
        assert_eq!(host.take().unwrap().key, 4);
        assert!(host.take().is_none());
        host.done(5);
        assert_eq!(wakes.load(Ordering::Relaxed), 2);
    }
}
