//! Calls through a real LiveKit server, which `tests/servers.sh` starts:
//!
//!     . core/tests/servers.sh up && cargo test --test livekit -- --ignored --test-threads 1

use std::future::Future;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::prelude::{Engine, BASE64_URL_SAFE_NO_PAD as BASE64};
use serde_json::{json, Value};
use slyng_bot_media::{
    Access, Call, CallEvent, Codec, Frame, JoinOptions, Listen, Output, Refusal, TrackEvents,
    TrackOptions, Travel,
};

const SECRET: &str = "slyng-e2e-livekit-secret-0000000000";

fn url() -> String {
    std::env::var("SLYNG_TEST_LIVEKIT").expect("SLYNG_TEST_LIVEKIT says where LiveKit is")
}

fn token(did: &str, room: &str, grants: &Value, metadata: &str) -> String {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
    let mut video = json!({ "room": room, "roomJoin": true });
    for (name, value) in grants.as_object().unwrap() {
        video[name] = value.clone();
    }
    let claims = json!({
        "iss": "e2ekey", "sub": did, "nbf": now.as_secs() - 5, "exp": now.as_secs() + 600,
        "video": video, "metadata": metadata,
    });
    let encode = |value: &Value| BASE64.encode(value.to_string());
    let body = format!("{}.{}", encode(&json!({ "alg": "HS256" })), encode(&claims));
    let key = aws_lc_rs::hmac::Key::new(aws_lc_rs::hmac::HMAC_SHA256, SECRET.as_bytes());
    let signature = aws_lc_rs::hmac::sign(&key, body.as_bytes());
    format!("{body}.{}", BASE64.encode(signature))
}

struct Bot {
    call: Call,
    did: String,
    room: String,
    events: Arc<Mutex<Vec<CallEvent>>>,
}

impl Bot {
    async fn join(did: &str, room: &str, travel: Travel) -> Self {
        let events = Arc::new(Mutex::new(Vec::new()));
        let (name, to, heard) = (did.to_string(), room.to_string(), events.clone());
        let options = JoinOptions {
            key: 0,
            channel_id: room.into(),
            access: Arc::new(move |public_key, pq_key_hash| {
                let keys = json!({ "public_key": public_key, "pq_key_hash": pq_key_hash });
                let token = token(&name, &to, &json!({}), &keys.to_string());
                Box::pin(async move { Ok(Access { url: url(), token }) })
            }),
            on_event: Arc::new(move |event| heard.lock().unwrap().push(event)),
            listen: Listen {
                audio: true,
                video: true,
            },
            travel,
        };
        Self {
            call: Call::join(options).await.unwrap(),
            did: did.into(),
            room: room.into(),
            events,
        }
    }

    fn count(&self, is_it: impl Fn(&CallEvent) -> bool) -> usize {
        self.events
            .lock()
            .unwrap()
            .iter()
            .filter(|event| is_it(event))
            .count()
    }

    fn has_heard(&self, from: &Bot, data: &[u8]) -> bool {
        self.count(
            |event| matches!(event, CallEvent::Audio(f) if f.did == from.did && f.data == data),
        ) > 0
    }

    fn has_seen(&self, from: &Bot, data: &[u8]) -> bool {
        self.count(
            |event| matches!(event, CallEvent::Video(f) if f.did == from.did && f.data == data),
        ) > 0
    }

    async fn publish(&self, codec: Codec) -> Output {
        let options = TrackOptions {
            name: codec.name().into(),
            codec,
            width: 640,
            height: 360,
            bitrate: if codec.is_video() { 1_000_000 } else { 0 },
        };
        self.call
            .publish(options, TrackEvents::default())
            .await
            .unwrap()
    }
}

/// Something that looks like a frame, and can be told from others.
fn frame(codec: Codec, mark: u8) -> Arc<Frame> {
    static COUNT: AtomicU32 = AtomicU32::new(1);
    let time = f64::from(COUNT.fetch_add(1, Ordering::Relaxed)) * 20.0;
    let data = match codec {
        Codec::Opus => vec![0xfc, mark, 1, 2, 3],
        _ => [vec![0; 20], vec![mark; 3000]].concat(),
    };
    Arc::new(Frame::new(codec, data, time, Instant::now()).unwrap())
}

async fn until(what: &str, mut is_so: impl FnMut() -> bool) {
    let since = Instant::now();
    while !is_so() {
        assert!(since.elapsed() < Duration::from_secs(30), "never: {what}");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// Sends until the others got it.
async fn through(output: &Output, mark: u8, from: &Bot, to: &[&Bot]) {
    let sent = frame(output.codec(), mark);
    until("it gets through", || {
        output.write(&frame(output.codec(), mark));
        to.iter().all(|to| match output.codec() {
            Codec::Opus => to.has_heard(from, &sent.data),
            _ => to.has_seen(from, &sent.data),
        })
    })
    .await;
}

fn run(test: impl Future<Output = ()>) {
    slyng_bot_media::runtime().block_on(test);
}

/// What a moderator does, with the server's own API.
async fn moderate(method: &str, body: Value) {
    let room = body["room"].as_str().unwrap().to_string();
    let token = token("", &room, &json!({ "roomAdmin": true }), "");
    let url = url().replacen("ws", "http", 1);
    let done = tokio::process::Command::new("curl")
        .args(["-sSf", "-H", "Content-Type: application/json", "-H"])
        .arg(format!("Authorization: Bearer {token}"))
        .args(["-d", &body.to_string()])
        .arg(format!("{url}/twirp/livekit.RoomService/{method}"))
        .status();
    assert!(done.await.unwrap().success());
}

#[test]
#[ignore = "needs LiveKit"]
fn people_hear_and_see_each_other_through_key_changes() {
    run(async {
        let maren = Bot::join("maren", "keys", Travel::Any).await;
        let (sound, picture) = (
            maren.publish(Codec::Opus).await,
            maren.publish(Codec::Vp8).await,
        );
        let teo = Bot::join("teo", "keys", Travel::Any).await;
        through(&sound, 1, &maren, &[&teo]).await;
        through(&picture, 2, &maren, &[&teo]).await;
        until("same code", || {
            let code = maren.call.code();
            code.len() == 6 && code == teo.call.code()
        })
        .await;
        let before = maren.call.code();
        // With a third person there is a new code and a new key, and it goes on.
        let priya = Bot::join("priya", "keys", Travel::Any).await;
        through(&sound, 3, &maren, &[&teo, &priya]).await;
        through(&picture, 4, &maren, &[&teo, &priya]).await;
        until("all three", || {
            teo.call.members().iter().filter(|m| m.ready).count() == 2
        })
        .await;
        assert_ne!(maren.call.code(), before);
        priya.call.leave_and_wait("left").await;
        until("she is gone", || maren.call.members().len() == 1).await;
        until("the same code again", || maren.call.code() == before).await;
        tokio::time::sleep(Duration::from_millis(600)).await;
        through(&sound, 5, &maren, &[&teo]).await;
        assert!(!priya.has_heard(&maren, &frame(Codec::Opus, 5).data));
        // Taken down and put up again.
        picture.close().await;
        let picture = maren.publish(Codec::Vp8).await;
        through(&picture, 6, &maren, &[&teo]).await;
        assert_eq!(maren.count(|e| matches!(e, CallEvent::Reconnecting(_))), 0);
    });
}

#[test]
#[ignore = "needs LiveKit"]
fn every_way_through_works() {
    // Through a TURN server, LiveKit has to be at an address that one can reach.
    let only_relay = std::env::var("NODE_IP").is_ok();
    run(async {
        for (i, travel) in [Travel::Any, Travel::OnlyTcp, Travel::OnlyRelay]
            .into_iter()
            .enumerate()
        {
            if (travel == Travel::OnlyRelay) != only_relay {
                continue;
            }
            let room = format!("way-{travel:?}");
            let maren = Bot::join("maren", &room, travel).await;
            let teo = Bot::join("teo", &room, travel).await;
            let (a, b) = (
                maren.publish(Codec::Vp8).await,
                teo.publish(Codec::Opus).await,
            );
            let since = Instant::now();
            through(&a, 1, &maren, &[&teo]).await;
            through(&b, 2, &teo, &[&maren]).await;
            println!("{travel:?}: {:?}", since.elapsed());
            tokio::time::sleep(Duration::from_millis(1100)).await;
            let protocol = maren.call.stats().protocol;
            assert_eq!(protocol, ["udp", "tcp", "udp"][i]);
        }
    });
}

#[test]
#[ignore = "needs LiveKit"]
fn nothing_goes_out_while_a_moderator_says_no() {
    run(async {
        let maren = Bot::join("maren", "rights", Travel::Any).await;
        let teo = Bot::join("teo", "rights", Travel::Any).await;
        let watched = Arc::new(Mutex::new(Vec::new()));
        let told = watched.clone();
        let options = TrackOptions {
            name: "v".into(),
            codec: Codec::Vp8,
            width: 640,
            height: 360,
            bitrate: 1_000_000,
        };
        let events = TrackEvents {
            on_watched: Some(Box::new(move |is| told.lock().unwrap().push(is))),
            on_keyframe_needed: None,
        };
        let picture = maren.call.publish(options, events).await.unwrap();
        through(&picture, 1, &maren, &[&teo]).await;
        let may = |sources: Value| {
            let permission = json!({ "canSubscribe": true, "canPublish": true, "canPublishData": true, "canPublishSources": sources });
            json!({ "room": "rights", "identity": "maren", "permission": permission })
        };
        moderate("UpdateParticipant", may(json!(["MICROPHONE"]))).await;
        until("told that nobody watches", || {
            watched.lock().unwrap().last() == Some(&false)
        })
        .await;
        tokio::time::sleep(Duration::from_millis(300)).await;
        for _ in 0..20 {
            picture.write(&frame(Codec::Vp8, 2));
        }
        // Publishing while it isn't allowed doesn't hang, and waits.
        let sound = maren.publish(Codec::Opus).await;
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert!(!teo.has_seen(&maren, &frame(Codec::Vp8, 2).data));
        moderate("UpdateParticipant", may(json!([]))).await;
        through(&picture, 3, &maren, &[&teo]).await;
        through(&sound, 4, &maren, &[&teo]).await;
        // Removed for good.
        moderate(
            "RemoveParticipant",
            json!({ "room": "rights", "identity": "maren" }),
        )
        .await;
        until("she is out", || maren.call.is_closed()).await;
        assert_eq!(
            maren.count(|e| matches!(e, CallEvent::Closed(why) if why == "removed from the call")),
            1
        );
        assert_eq!(maren.count(|e| matches!(e, CallEvent::Reconnecting(_))), 0);
    });
}

#[test]
#[ignore = "needs LiveKit"]
fn joining_again_takes_the_place_of_the_first() {
    run(async {
        let first = Bot::join("maren", "twice", Travel::Any).await;
        let second = Bot::join("maren", "twice", Travel::Any).await;
        until("the first is out", || first.call.is_closed()).await;
        assert_eq!(
            first.count(
                |e| matches!(e, CallEvent::Closed(why) if why == "joined from somewhere else")
            ),
            1
        );
        assert!(second.call.is_connected());
        let refused = Call::join(JoinOptions {
            key: 0,
            channel_id: "twice".into(),
            access: Arc::new(|_, _| {
                Box::pin(async {
                    Err(Refusal {
                        code: Some("forbidden".into()),
                        message: "No".into(),
                    })
                })
            }),
            on_event: Arc::new(|_| {}),
            listen: Listen::default(),
            travel: Travel::Any,
        });
        assert!(refused.await.err().unwrap().is_final());
    });
}

/// Longer than anything that could end a connection where nobody says anything.
#[test]
#[ignore = "needs LiveKit, and 45 seconds"]
fn an_empty_call_stays_up() {
    run(async {
        let maren = Bot::join("maren", "empty", Travel::Any).await;
        tokio::time::sleep(Duration::from_secs(45)).await;
        assert_eq!(maren.count(|e| matches!(e, CallEvent::Reconnecting(_))), 0);
        let teo = Bot::join("teo", "empty", Travel::Any).await;
        let sound = maren.publish(Codec::Opus).await;
        through(&sound, 1, &maren, &[&teo]).await;
    });
}

/// `SLYNG_TEST_CONTAINER` is LiveKit's. Frozen for a moment it is like a bad
/// network, and started again it has forgotten everyone.
#[test]
#[ignore = "needs LiveKit in a container of its own"]
fn comes_back_after_trouble() {
    let container = std::env::var("SLYNG_TEST_CONTAINER").expect("SLYNG_TEST_CONTAINER");
    let docker = |act: &'static str| {
        let container = container.clone();
        async move {
            let done = tokio::process::Command::new("docker")
                .args([act, &container])
                .output();
            assert!(done.await.unwrap().status.success());
        }
    };
    run(async {
        let maren = Bot::join("maren", "trouble", Travel::Any).await;
        let teo = Bot::join("teo", "trouble", Travel::Any).await;
        let sound = maren.publish(Codec::Opus).await;
        through(&sound, 1, &maren, &[&teo]).await;
        let code = maren.call.code();

        docker("pause").await;
        tokio::time::sleep(Duration::from_secs(3)).await;
        docker("unpause").await;
        through(&sound, 2, &maren, &[&teo]).await;
        assert_eq!(maren.count(|e| matches!(e, CallEvent::Reconnecting(_))), 0);

        docker("restart").await;
        until("she noticed", || {
            maren.count(|e| matches!(e, CallEvent::Reconnecting(_))) > 0
        })
        .await;
        until("both are back", || {
            maren.call.is_connected() && teo.call.is_connected()
        })
        .await;
        assert_eq!(maren.count(|e| matches!(e, CallEvent::Reconnected)), 1);
        through(&sound, 3, &maren, &[&teo]).await;
        // With the same keys, so nobody has to compare again.
        assert_eq!(maren.call.code(), code);
        assert_eq!(maren.room, teo.room);
    });
}
