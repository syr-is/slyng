//! Against a server of our own, which can be told to do what LiveKit only does
//! at the worst moment. Its media connection is a real one.

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;

use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

use super::*;
use crate::call::{Call, CallEvent, JoinOptions, TrackEvents, TrackOptions};

/// What the server does, and what it was told on each connection.
#[derive(Default)]
struct Server {
    port: u16,
    connections: AtomicUsize,
    told: Mutex<Vec<(usize, Ask)>>,
    /// Before it answers anyone who comes back, in milliseconds.
    slow: AtomicU64,
    /// Takes the right to send away when asked to take a track.
    forbids: AtomicBool,
    /// Never says anything about sound.
    ignores_sound: AtomicBool,
}

impl Server {
    async fn start() -> Arc<Self> {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let server = Arc::new(Self {
            port: listener.local_addr().unwrap().port(),
            ..Default::default()
        });
        let all = server.clone();
        tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                tokio::spawn(all.clone().serve(stream));
            }
        });
        server
    }

    fn me(may_send: bool) -> proto::ParticipantInfo {
        let permission = proto::ParticipantPermission {
            can_publish: may_send,
            ..Default::default()
        };
        proto::ParticipantInfo {
            sid: "PA_me".into(),
            identity: "bot".into(),
            permission: Some(permission),
            ..Default::default()
        }
    }

    // What the library wants to have back.
    #[allow(clippy::result_large_err)]
    async fn serve(self: Arc<Self>, stream: TcpStream) {
        let number = self.connections.fetch_add(1, Ordering::SeqCst);
        let mut is_back = false;
        let look = |request: &Request, response: Response| {
            is_back = request.uri().to_string().contains("reconnect=1");
            Ok(response)
        };
        let Ok(mut ws) = tokio_tungstenite::accept_hdr_async(stream, look).await else {
            return;
        };
        let to_send = |message| {
            let message = Some(message);
            WsMessage::Binary(proto::SignalResponse { message }.encode_to_vec().into())
        };
        if number > 0 {
            let slow = self.slow.load(Ordering::SeqCst);
            tokio::time::sleep(Duration::from_millis(slow)).await;
        }
        let first = if is_back {
            Tell::Reconnect(Default::default())
        } else {
            Tell::Join(proto::JoinResponse {
                participant: Some(Self::me(true)),
                ..Default::default()
            })
        };
        let _ = ws.send(to_send(first)).await;
        let mut peer = Peer::new(true, false, Vec::new(), Travel::Any);
        loop {
            while peer.poll().unwrap().is_some() {}
            let wake = peer.wake();
            let message = tokio::select! {
                arrived = peer.arrival() => {
                    let _ = peer.receive(arrived);
                    continue;
                }
                () = tokio::time::sleep_until(wake.into()) => {
                    let _ = peer.tick();
                    continue;
                }
                message = ws.next() => message,
            };
            let Some(Ok(message)) = message else { return };
            let WsMessage::Binary(data) = message else {
                continue;
            };
            let Some(asked) = proto::SignalRequest::decode(data).unwrap().message else {
                continue;
            };
            self.told.lock().unwrap().push((number, asked.clone()));
            let answer = match asked {
                Ask::Offer(offer) => {
                    let offer = SdpOffer::from_sdp_string(&offer.sdp).unwrap();
                    let answer = peer.rtc.sdp_api().accept_offer(offer).unwrap();
                    peer.described();
                    Tell::Answer(describe("answer", answer.to_sdp_string()))
                }
                Ask::AddTrack(_) if self.forbids.load(Ordering::SeqCst) => {
                    Tell::Update(proto::ParticipantUpdate {
                        participants: vec![Self::me(false)],
                    })
                }
                Ask::AddTrack(track)
                    if track.r#type() == proto::TrackType::Audio
                        && self.ignores_sound.load(Ordering::SeqCst) =>
                {
                    continue
                }
                Ask::AddTrack(track) => Tell::TrackPublished(proto::TrackPublishedResponse {
                    track: Some(proto::TrackInfo {
                        sid: format!("TR_{}", track.cid),
                        ..Default::default()
                    }),
                    cid: track.cid,
                }),
                _ => continue,
            };
            let _ = ws.send(to_send(answer)).await;
        }
    }

    fn access(&self) -> Access {
        let claims = BASE64.encode(r#"{"sub":"bot","exp":99999999999}"#);
        Access {
            url: format!("ws://127.0.0.1:{}", self.port),
            token: format!("a.{claims}.c"),
        }
    }

    async fn connect(&self) -> LiveKit {
        let access = self.access();
        let get: GetAccess = Arc::new(move || {
            let access = access.clone();
            Box::pin(async move { Ok(access) })
        });
        let connecting = LiveKit::connect(get, Listen::default(), Travel::Any);
        connecting.await.ok().unwrap().0
    }

    /// And a list of why it closed, if it did.
    async fn join(&self) -> (Call, Arc<Mutex<Vec<String>>>) {
        let closed = Arc::new(Mutex::new(Vec::new()));
        let (access, list) = (self.access(), closed.clone());
        let options = JoinOptions {
            key: 0,
            channel_id: "channel".into(),
            access: Arc::new(move |_, _| {
                let access = access.clone();
                Box::pin(async move { Ok(access) })
            }),
            on_event: Arc::new(move |event| {
                if let CallEvent::Closed(reason) = event {
                    list.lock().unwrap().push(reason);
                }
            }),
            listen: Listen::default(),
            travel: Travel::Any,
        };
        (Call::join(options).await.unwrap(), closed)
    }

    fn was_left(&self, number: usize) -> bool {
        let told = self.told.lock().unwrap();
        told.iter()
            .any(|(at, ask)| *at == number && matches!(ask, Ask::Leave(_)))
    }
}

fn track(id: u64, codec: Codec) -> Track {
    Track {
        id,
        name: codec.name().into(),
        codec,
        width: 640,
        height: 360,
        bitrate: 1_000_000,
    }
}

async fn until(what: &str, mut is_so: impl FnMut() -> bool) {
    let since = Instant::now();
    while !is_so() {
        assert!(since.elapsed() < Duration::from_secs(10), "never: {what}");
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

/// Lets it work until something is so.
async fn drive(livekit: &mut LiveKit, what: &str, is_so: impl Fn(&LiveKit) -> bool) {
    let since = Instant::now();
    while !is_so(livekit) {
        assert!(since.elapsed() < Duration::from_secs(10), "never: {what}");
        let woken = tokio::time::timeout(Duration::from_millis(50), livekit.wait()).await;
        if let Ok(woken) = woken {
            livekit.handle(woken);
        }
    }
}

#[tokio::test]
async fn waits_for_no_answer_about_what_it_may_not_send() {
    let server = Server::start().await;
    server.forbids.store(true, Ordering::SeqCst);
    let mut livekit = server.connect().await;
    drive(&mut livekit, "set up", |own| own.answer_by.is_none()).await;
    livekit.publish(track(1, Codec::Opus));
    assert!(livekit.answer_by.is_some());
    drive(&mut livekit, "forbidden", |own| own.lines.is_empty()).await;
    assert!(livekit.answer_by.is_none());
    // The same if the program changes its mind.
    livekit.unpublish(1);
    livekit.rights = None;
    livekit.publish(track(2, Codec::Opus));
    livekit.unpublish(2);
    assert!(livekit.answer_by.is_none());
}

#[tokio::test]
async fn others_do_not_wait_for_a_track_that_is_gone() {
    let server = Server::start().await;
    server.ignores_sound.store(true, Ordering::SeqCst);
    let mut livekit = server.connect().await;
    livekit.publish(track(1, Codec::Vp8));
    livekit.publish(track(2, Codec::Opus));
    drive(&mut livekit, "taken", |own| own.lines[0].taken.is_some()).await;
    livekit.unpublish(2);
    assert!(livekit.answer_by.is_some());
    drive(&mut livekit, "ready", |own| own.is_ready(1)).await;
    assert!(livekit.answer_by.is_none());
}

#[tokio::test]
async fn keeps_nothing_of_tracks_that_are_gone() {
    let server = Server::start().await;
    let mut livekit = server.connect().await;
    for id in 0..3 {
        livekit.publish(track(id, Codec::Vp8));
        drive(&mut livekit, "ready", |own| own.is_ready(id)).await;
        assert_eq!(livekit.publisher.kept_tracks(), 1);
        livekit.unpublish(id);
        assert_eq!(livekit.publisher.kept_tracks(), 0);
        drive(&mut livekit, "gone", LiveKit::is_quiet).await;
    }
}

#[tokio::test]
async fn sleeps_while_the_server_is_away() {
    let server = Server::start().await;
    let mut livekit = server.connect().await;
    drive(&mut livekit, "connected", |own| own.publisher.connected).await;
    server.slow.store(60_000, Ordering::SeqCst);
    livekit.resume();
    livekit.answer_by = Some(Instant::now());
    let since = Instant::now();
    let mut count = 0;
    while since.elapsed() < Duration::from_secs(1) {
        let woken = tokio::time::timeout(Duration::from_millis(100), livekit.wait()).await;
        if let Ok(woken) = woken {
            livekit.handle(woken);
        }
        count += 1;
    }
    assert!(!livekit.closed && livekit.socket.is_none());
    assert!(count < 200, "{count} times");
}

/// Waiting takes no time here.
#[tokio::test(start_paused = true)]
async fn getting_back_does_not_wait_forever_for_a_new_token() {
    let never: GetAccess = Arc::new(|| Box::pin(std::future::pending()));
    let trying = get_back(
        "ws://127.0.0.1:9".into(),
        "a.e30.c".into(),
        "PA".into(),
        never,
    );
    let back = tokio::time::timeout(Duration::from_secs(60), trying).await;
    assert!(matches!(back, Ok(Back::No)));
}

#[tokio::test]
async fn says_goodbye_when_leaving_on_the_way_back() {
    for all in [true, false] {
        let server = Server::start().await;
        let (call, closed) = server.join().await;
        server.slow.store(300, Ordering::SeqCst);
        call.break_off(all);
        until("coming back", || {
            server.connections.load(Ordering::SeqCst) == 2
        })
        .await;
        call.leave_and_wait("left").await;
        until("goodbye", || server.was_left(1)).await;
        assert_eq!(*closed.lock().unwrap(), ["left"]);
        // And it stays away.
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(server.connections.load(Ordering::SeqCst), 2);
    }
}

#[tokio::test]
async fn leaves_once_nobody_has_the_call_anymore() {
    let server = Server::start().await;
    let (call, closed) = server.join().await;
    let other = call.clone();
    let options = TrackOptions {
        name: "sound".into(),
        codec: Codec::Opus,
        width: 0,
        height: 0,
        bitrate: 0,
    };
    let output = call.publish(options, TrackEvents::default()).await;
    // What once played in it doesn't keep the bot there.
    let player = crate::Playback::player(1, call.clone(), Arc::new(|_| {}));
    let source = crate::PlaySource::Address("/no/such/file".into());
    assert!(player.play(source, Default::default(), 1).await.is_err());
    drop((call, output, player));
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(other.is_connected() && !server.was_left(0));
    drop(other);
    until("goodbye", || server.was_left(0)).await;
    assert_eq!(*closed.lock().unwrap(), ["left"]);
}

/// On one thread, so the call gets to none of the frames while they are written.
#[tokio::test]
async fn nothing_follows_a_gap_but_a_keyframe() {
    let server = Server::start().await;
    let (call, _) = server.join().await;
    let options = TrackOptions {
        name: "picture".into(),
        codec: Codec::Vp8,
        width: 640,
        height: 360,
        bitrate: 1_000_000,
    };
    let output = call.publish(options, TrackEvents::default()).await.unwrap();
    let time = AtomicU64::new(0);
    let write = |is_keyframe: bool| {
        let time = time.fetch_add(33, Ordering::Relaxed) as f64;
        let data = [vec![u8::from(!is_keyframe)], vec![0; 30]].concat();
        let frame = Frame::new(Codec::Vp8, data, time, Instant::now()).unwrap();
        assert_eq!(frame.keyframe, is_keyframe);
        output.write(&Arc::new(frame));
    };
    let sent = || {
        let stats = call.stats();
        (stats.frames, stats.skipped)
    };
    until("ready", || {
        write(true);
        sent().0 > 0
    })
    .await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    let (frames, skipped) = sent();

    write(true);
    (0..300).for_each(|_| write(false));
    until("through", || sent().0 == frames + 256).await;
    write(false);
    until("left out", || sent().1 == skipped + 1).await;
    write(false);
    until("still left out", || sent().1 == skipped + 2).await;
    write(true);
    write(false);
    until("going on", || sent() == (frames + 258, skipped + 2)).await;
}
