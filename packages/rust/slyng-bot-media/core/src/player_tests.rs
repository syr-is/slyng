//! Those of `player.test.ts`, `versions.test.ts` and `broadcast.test.ts`.
//! ffmpeg is the real one.

use std::path::PathBuf;
use std::process::Command;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::time::sleep;

use super::*;
use crate::call::fake::{FakeCall, Seen};
use crate::call::{ASK_TOPIC, CONTROL_TOPIC, WANT_TOPIC};

/// What the tests play, made once.
fn dir() -> &'static PathBuf {
    static DIR: LazyLock<PathBuf> = LazyLock::new(|| {
        let dir = std::env::temp_dir().join(format!("slyng-player-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let ffmpeg = |args: &str| {
            let done = Command::new("ffmpeg")
                .args(["-loglevel", "error", "-y"])
                .args(args.split(' '))
                .current_dir(&dir)
                .status();
            assert!(done.unwrap().success(), "{args}");
        };
        let cue = |n: u32| {
            format!(
                "{}\n00:00:0{n},000 --> 00:00:0{},000\n<i>{n}</i>\n",
                n + 1,
                n + 1
            )
        };
        let cues: Vec<_> = (0..8).map(cue).collect();
        std::fs::write(dir.join("inside.srt"), cues.join("\n")).unwrap();
        let vtt = "WEBVTT\n\n00:00.000 --> 00:08.000\nFrom a file\n";
        std::fs::write(dir.join("next.vtt"), vtt).unwrap();
        let x264 = "-c:v libx264 -preset ultrafast -pix_fmt yuv420p -g 25";
        ffmpeg(&format!("-f lavfi -i testsrc2=size=320x240:rate=25:duration=30 -f lavfi -i sine=duration=30 {x264} -c:a aac film.mp4"));
        ffmpeg(&format!("-f lavfi -i testsrc2=size=854x480:rate=30:duration=8 -f lavfi -i sine=duration=8 -i inside.srt -map 0:v -map 1:a -map 1:a -map 2:s {x264} -c:a libopus -c:s srt film.mkv"));
        ffmpeg("-f lavfi -i sine=duration=1 sound.wav");
        ffmpeg("-i film.mp4 -an -c copy -t 1 silent.mp4");
        ffmpeg("-i film.mp4 -c copy -t 8 film.ts");
        dir
    });
    &DIR
}

fn file(name: &str) -> PlaySource {
    PlaySource::Address(dir().join(name).display().to_string())
}

fn input(args: &str) -> PlaySource {
    PlaySource::Input(args.split(' ').map(String::from).collect())
}

fn small() -> PlayOptions {
    PlayOptions {
        allow_files: true,
        height: Some(180),
        bitrate: Some(200_000),
        ..Default::default()
    }
}

fn sound_only() -> PlayOptions {
    PlayOptions {
        audio_only: true,
        ..small()
    }
}

fn options(json: Value) -> PlayOptions {
    serde_json::from_value(json).unwrap()
}

type Events = Arc<Mutex<Vec<String>>>;

fn listener() -> (Events, OnPlayerEvent) {
    let events = Events::default();
    let list = events.clone();
    let on_event: OnPlayerEvent = Arc::new(move |event| {
        let text = match event {
            PlayerEvent::State(state) => state.name().to_string(),
            PlayerEvent::Ended => "ended".into(),
            PlayerEvent::Error(error) => format!("error {}", error.code),
            PlayerEvent::Seeked(to) => format!("seeked {to}"),
            PlayerEvent::SourceChange(tag) => format!("source {tag:?}"),
            PlayerEvent::Attached(_) => "attached".into(),
            PlayerEvent::Detached(_, error) => format!("detached {:?}", error.map(|e| e.code)),
            PlayerEvent::Viewers(_, watching) => format!("viewers {watching}"),
            PlayerEvent::Control(_, did, press) => {
                format!("{did} {} {:?}", press.action, press.position)
            }
        };
        list.lock().unwrap().push(text);
    });
    (events, on_event)
}

fn player(call: &FakeCall) -> (Playback, Events) {
    let (events, on_event) = listener();
    (Playback::player(1, call.call.clone(), on_event), events)
}

fn broadcast() -> (Playback, Events) {
    let (events, on_event) = listener();
    (Playback::broadcast(2, on_event), events)
}

async fn wait(ms: u64) {
    sleep(Duration::from_millis(ms)).await;
}

async fn until(what: &str, mut is_so: impl FnMut() -> bool) {
    for _ in 0..500 {
        if is_so() {
            return;
        }
        wait(10).await;
    }
    panic!("never: {what}");
}

fn encoders(playback: &Playback) -> usize {
    let inner = playback.lock();
    let versions = inner.session.iter().flat_map(|session| &session.versions);
    versions.filter(|own| own.encoder.is_some()).count()
}

impl FakeCall {
    fn with<T>(&self, look: impl FnOnce(&Seen) -> T) -> T {
        look(&self.seen.lock().unwrap())
    }
    /// How many pictures or pieces of sound came.
    fn count(&self, is_video: bool) -> usize {
        self.with(|seen| {
            let tracks = seen
                .tracks
                .iter()
                .filter(|own| own.codec.is_video() == is_video);
            tracks.map(|own| own.frames.len()).sum()
        })
    }
    /// All pictures.
    fn pictures(&self) -> Vec<Arc<Frame>> {
        self.with(|seen| {
            let tracks = seen.tracks.iter().filter(|own| own.codec.is_video());
            tracks
                .flat_map(|own| &own.frames)
                .map(|(frame, _)| frame.clone())
                .collect()
        })
    }
    fn open(&self) -> Vec<&'static str> {
        self.with(|seen| {
            let open = seen.tracks.iter().filter(|own| own.is_open);
            let mut names: Vec<_> = open.map(|own| own.codec.name()).collect();
            names.sort();
            names
        })
    }
    fn manifest(&self) -> Value {
        self.with(|seen| {
            let mut told = seen.told.iter().rev();
            let found = told.find(|(_, _, own)| own["type"] == "slyng.stream-manifest/0.1");
            found.unwrap().2.clone()
        })
    }
    fn texts(&self, who: &str) -> Vec<String> {
        self.with(|seen| {
            let told = seen.told.iter().filter(|(to, topic, _)| {
                to.as_deref() == Some(who) && *topic == "slyng.stream.text"
            });
            let texts = told.map(|(_, _, own)| own["text"].as_str().unwrap().to_string());
            texts.collect()
        })
    }
    /// Something new arrives there, or nothing.
    async fn goes_on(&self, goes: bool) {
        let before = (self.count(true), self.count(false));
        wait(500).await;
        let after = (self.count(true), self.count(false));
        assert_eq!(
            after.0 > before.0 + 5,
            goes,
            "pictures: {before:?} {after:?}"
        );
        assert_eq!(after.1 > before.1 + 10, goes, "sound: {before:?} {after:?}");
    }
}

fn code(result: Result<(), PlayerError>) -> &'static str {
    result.unwrap_err().code
}

/// They go by the clock, so only one at a time.
static BUSY: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

#[tokio::test]
async fn plays_a_file_in_real_time_and_tells_where_it_is() {
    let _turn = BUSY.acquire().await;
    let call = FakeCall::new();
    let (player, _) = player(&call);
    let files = options(json!({ "allowFiles": true }));
    player.play(file("film.mp4"), files, 1).await.unwrap();
    assert_eq!(player.state(), PlayerState::Playing);
    assert!(!player.is_live() && player.can_seek() && player.can_pause());
    wait(1500).await;
    assert!((29_900.0..30_200.0).contains(&player.duration().unwrap()));
    assert!((1300.0..1750.0).contains(&player.position()));
    let (pictures, sounds) = (call.count(true), call.count(false));
    assert!((36..60).contains(&pictures), "{pictures}");
    assert!((60..95).contains(&sounds), "{sounds}");
    let mut late: Vec<_> = call.with(|seen| {
        let frames = seen.tracks.iter().flat_map(|own| &own.frames);
        frames
            .map(|(frame, at)| at.saturating_duration_since(frame.at))
            .collect()
    });
    late.sort();
    let most = late[late.len() * 95 / 100];
    assert!(most < Duration::from_millis(60), "{most:?}");
    // 4 by 3, with bars to 16 by 9 and not blown up.
    call.with(|seen| assert_eq!(seen.tracks[0].size, (428, 240)));
    player.stop().await;
    assert!(call.open().is_empty());
}

#[tokio::test]
async fn keeps_the_picture_there_while_paused_also_after_a_jump() {
    let _turn = BUSY.acquire().await;
    let call = FakeCall::new();
    let (player, _) = player(&call);
    player.play(file("film.mp4"), small(), 1).await.unwrap();
    wait(500).await;
    player.pause().unwrap();
    let paused = call.count(true);
    until("the same again", || call.count(true) > paused + 2).await;
    // Someone may come at any time, so there is always another keyframe.
    let stills = call.pictures().split_off(paused);
    assert!(stills[0].keyframe && stills[1..].iter().any(|own| own.keyframe));
    wait(700).await;
    assert!(call.count(true) <= paused + 4);

    let jumped = call.count(true);
    player.seek(20_000.0).unwrap();
    until("the picture there", || call.count(true) > jumped + 1).await;
    assert_eq!(player.state(), PlayerState::Paused);

    let resumed = call.count(true);
    player.resume();
    wait(700).await;
    let all = call.pictures();
    assert!(all.len() > resumed + 8);
    assert!(all[resumed..].iter().take(2).any(|own| own.keyframe));
    assert!(all.windows(2).all(|two| two[1].at > two[0].at));
    player.stop().await;
}

#[tokio::test]
async fn pauses_resumes_seeks_and_ends() {
    let _turn = BUSY.acquire().await;
    let call = FakeCall::new();
    let (player, events) = player(&call);
    player.play(file("film.mp4"), small(), 7).await.unwrap();
    wait(300).await;
    player.pause().unwrap();
    let (at, count) = (player.position(), call.count(false));
    wait(700).await;
    assert_eq!(player.position(), at);
    assert!(call.count(false) <= count + 1);
    player.resume();
    wait(300).await;
    assert!((at + 200.0..at + 400.0).contains(&player.position()));
    player.seek(29_000.0).unwrap();
    until("ended", || {
        events.lock().unwrap().contains(&"ended".to_string())
    })
    .await;
    let all = "attached|buffering|source Some(7)|playing|paused|buffering|playing|buffering|seeked 29000|playing|source None|ended";
    assert_eq!(events.lock().unwrap().join("|"), all);
    assert_eq!(player.state(), PlayerState::Idle);
    until("closed", || call.open().is_empty()).await;
    call.with(|seen| {
        for track in &seen.tracks {
            assert!(track
                .frames
                .windows(2)
                .all(|two| two[1].0.at >= two[0].0.at));
        }
    });
}

#[tokio::test]
async fn changes_the_volume_right_away() {
    let _turn = BUSY.acquire().await;
    let call = FakeCall::new();
    let (player, _) = player(&call);
    player
        .play(input("-f lavfi -i sine"), PlayOptions::default(), 1)
        .await
        .unwrap();
    let loudness = || {
        call.with(|seen| {
            let mut decoder = opus::Decoder::new().unwrap();
            let frames = &seen.tracks.last().unwrap().frames;
            let peaks: Vec<i16> = frames
                .iter()
                .map(|(frame, _)| {
                    decoder
                        .decode(&frame.data)
                        .unwrap()
                        .into_iter()
                        .max()
                        .unwrap()
                })
                .collect();
            f64::from(*peaks[peaks.len() - 3..].iter().max().unwrap())
        })
    };
    wait(500).await;
    let normal = loudness();
    player.set_volume(0.25).unwrap();
    wait(300).await;
    assert!((loudness() / normal - 0.25).abs() < 0.05);
    assert_eq!(code(player.set_volume(3.0)), "invalid");
    player.stop().await;
}

#[tokio::test]
async fn plays_what_has_only_sound_or_only_a_picture() {
    let _turn = BUSY.acquire().await;
    let call = FakeCall::new();
    let (player, _) = player(&call);
    player.play(file("sound.wav"), small(), 1).await.unwrap();
    assert_eq!(call.open(), ["opus"]);
    player.play(file("silent.mp4"), small(), 1).await.unwrap();
    assert_eq!(call.open(), ["vp8"]);
    let both = input("-f lavfi -i testsrc2 -f lavfi -i sine");
    player.play(both, small(), 1).await.unwrap();
    assert_eq!(call.open(), ["opus", "vp8"]);
    player
        .play(file("film.mp4"), sound_only(), 1)
        .await
        .unwrap();
    assert_eq!(call.open(), ["opus"]);
    // Bytes that someone hands over have no other place to go.
    let bytes = std::io::Cursor::new(std::fs::read(dir().join("film.ts")).unwrap());
    player
        .play(PlaySource::Stream(Box::new(bytes)), small(), 1)
        .await
        .unwrap();
    wait(300).await;
    assert!(call.count(true) > 3);
    assert_eq!(code(player.seek(0.0)), "not_seekable");
    player.stop().await;
}

#[tokio::test]
async fn says_what_is_wrong() {
    for rewind in [f64::NAN, f64::INFINITY, -1.0] {
        let rewind = Some(rewind);
        let refused = PlayOptions { rewind, ..small() }.versions().unwrap_err();
        assert_eq!(refused.message, "The minutes to go back can only be a number from 0. Without it, it is up to the viewer");
    }
    let _turn = BUSY.acquire().await;
    let call = FakeCall::new();
    let (player, events) = player(&call);
    let none = PlayOptions::default;
    let refused = player.play(file("film.mp4"), none(), 1).await;
    assert_eq!(code(refused), "source_refused");
    let local = PlaySource::Address("http://127.0.0.1/".into());
    assert_eq!(code(player.play(local, none(), 1).await), "source_refused");
    assert_eq!(
        code(player.play(file("none.mp4"), small(), 1).await),
        "source_failed"
    );
    let missing = options(json!({ "allowFiles": true, "ffmpeg": "no-such-ffmpeg" }));
    let missing = player.play(file("film.mp4"), missing, 1).await.unwrap_err();
    assert_eq!(missing.code, "ffmpeg_missing");
    assert!(missing.message.contains("Install it"));
    for (wrong, expected) in [
        (json!({ "rewind": -1 }), "invalid"),
        (json!({ "video": [{ "codec": "av1" }] }), "invalid"),
        (
            json!({ "video": vec![json!({ "codec": "vp8" }); 100] }),
            "too_many_tracks",
        ),
        (
            json!({ "subtitles": [{ "index": 3, "text": false }] }),
            "subtitles_not_text",
        ),
        // The same rules for subtitles as for the film.
        (
            json!({ "subtitles": [{ "source": "http://127.0.0.1/a.srt" }] }),
            "source_refused",
        ),
    ] {
        let mut wrong = wrong;
        wrong["allowFiles"] = true.into();
        let result = player.play(file("film.mp4"), options(wrong), 1).await;
        assert_eq!(code(result), expected);
    }
    let starting = player.play(file("film.mp4"), small(), 1);
    player.stop().await;
    assert_eq!(code(starting.await), "stopped");
    let replaced = player.play(file("film.mp4"), small(), 1);
    player.play(file("film.mp4"), small(), 1).await.unwrap();
    assert_eq!(code(replaced.await), "stopped");
    assert_eq!(player.state(), PlayerState::Playing);
    assert!(!events
        .lock()
        .unwrap()
        .iter()
        .any(|own| own.starts_with("error")));
    player.stop().await;
}

#[tokio::test]
async fn waits_with_a_film_while_the_call_is_away() {
    let _turn = BUSY.acquire().await;
    let call = FakeCall::new();
    let (player, _) = player(&call);
    player.play(file("film.mp4"), small(), 1).await.unwrap();
    wait(200).await;
    call.set_state(false, Note::Reconnecting);
    let at = player.position();
    assert_eq!(player.state(), PlayerState::Buffering);
    wait(400).await;
    assert_eq!(player.position(), at);
    call.set_state(true, Note::Reconnected);
    assert_eq!(player.state(), PlayerState::Playing);
    call.set_state(false, Note::Closed);
    assert_eq!(player.state(), PlayerState::Idle);
    assert_eq!(
        code(player.play(file("film.mp4"), small(), 1).await),
        "left"
    );
}

/// Sends some of a stream and stops in the middle, or says there is nothing.
async fn serve(gone: Arc<std::sync::atomic::AtomicBool>) -> (u16, Arc<AtomicUsize>) {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let asked = Arc::new(AtomicUsize::new(0));
    let count = asked.clone();
    let bytes = std::fs::read(dir().join("film.ts")).unwrap();
    tokio::spawn(async move {
        loop {
            let (mut stream, _) = listener.accept().await.unwrap();
            count.fetch_add(1, Ordering::Relaxed);
            let (bytes, gone) = (bytes.clone(), gone.load(Ordering::Relaxed));
            tokio::spawn(async move {
                let _ = stream.read(&mut [0; 4096]).await;
                if gone {
                    let none = b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n";
                    return drop(stream.write_all(none).await);
                }
                let _ = stream.write_all(b"HTTP/1.1 200 OK\r\n\r\n").await;
                let _ = stream.write_all(&bytes).await;
                wait(60_000).await;
            });
        }
    });
    (port, asked)
}

fn break_off(player: &Playback) {
    let inner = player.lock();
    let (_, decoder) = inner.session.as_ref().unwrap().decoded.as_ref().unwrap();
    decoder.kill("gone");
}

#[tokio::test]
async fn comes_back_to_a_live_stream_without_passwords_in_errors() {
    let _turn = BUSY.acquire().await;
    let gone = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let (port, asked) = serve(gone.clone()).await;
    let call = FakeCall::new();
    let (player, _) = player(&call);
    let url = || PlaySource::Address(format!("http://me:hunter2@127.0.0.1:{port}/live"));
    let options = || options(json!({ "allowLocal": true, "height": 180, "rewind": 3 }));
    player.play(url(), options(), 1).await.unwrap();
    assert!(player.is_live() && !player.can_seek() && player.can_pause());
    let manifest = call.manifest();
    assert_eq!(
        (&manifest["live"], &manifest["rewind"]),
        (&json!(true), &json!(3.0))
    );
    let before = asked.load(Ordering::Relaxed);
    break_off(&player);
    until("away", || player.state() == PlayerState::Buffering).await;
    // Resumed while waiting to try again, it opens the source once.
    player.pause().unwrap();
    player.resume();
    until("back", || player.state() == PlayerState::Playing).await;
    wait(1500).await;
    assert_eq!(asked.load(Ordering::Relaxed), before + 1);
    player.pause().unwrap();
    assert_eq!(player.state(), PlayerState::Paused);
    player.resume();
    until("back again", || player.state() == PlayerState::Playing).await;
    player.stop().await;
    gone.store(true, Ordering::Relaxed);
    let error = player.play(url(), options(), 1).await.unwrap_err();
    assert!(
        error.message.contains("404") && !error.message.contains("hunter2"),
        "{error}"
    );
}

fn versions() -> PlayOptions {
    options(json!({
        "allowFiles": true,
        "video": [
            { "codec": "h264", "height": 480, "bitrate": 900_000 },
            { "codec": "vp9", "height": 240, "bitrate": 300_000 },
            { "codec": "vp8", "height": 240, "fps": 15, "bitrate": 300_000 },
        ],
        "audio": [
            { "index": 1, "language": "en" },
            { "index": 2, "language": "de", "kind": "commentary" },
        ],
        "subtitles": [
            { "index": 3, "language": "en" },
            { "source": dir().join("next.vtt"), "language": "fr", "label": "Next to it" },
        ],
    }))
}

#[tokio::test]
async fn offers_every_version_in_its_own_format() {
    let _turn = BUSY.acquire().await;
    let call = FakeCall::new();
    let (player, _) = player(&call);
    player.play(file("film.mkv"), versions(), 1).await.unwrap();
    wait(900).await;
    let manifest = call.manifest();
    let of = |list: &str, keys: &[&str]| -> Vec<Value> {
        let all = manifest[list].as_array().unwrap().iter();
        all.map(|own| keys.iter().map(|key| own[key].clone()).collect())
            .collect()
    };
    assert_eq!(
        of("video", &["width", "height", "fps"]),
        [
            json!([854, 480, 30.0]),
            json!([426, 240, 30.0]),
            json!([426, 240, 15.0])
        ]
    );
    assert!(manifest["video"][1]["mime"]
        .as_str()
        .unwrap()
        .starts_with("video/VP9"));
    assert_eq!(
        of("audio", &["language", "kind"]),
        [json!(["en", "main"]), json!(["de", "commentary"])]
    );
    assert_eq!(
        of("subtitles", &["id", "language", "label"]),
        [json!(["s1", "en", ""]), json!(["s2", "fr", "Next to it"])]
    );
    assert!(manifest.get("live").is_none());
    let counts = call.with(|seen| {
        let all: Vec<_> = seen
            .tracks
            .iter()
            .filter(|own| own.codec.is_video())
            .collect();
        for (track, offered) in all.iter().zip(manifest["video"].as_array().unwrap()) {
            assert_eq!(track.name, offered["track"]);
            let keys: Vec<_> = track
                .frames
                .iter()
                .map(|(frame, _)| frame.keyframe)
                .collect();
            assert!(keys[0] && !keys[1..10].contains(&true), "{}", track.name);
        }
        all.iter().map(|own| own.frames.len()).collect::<Vec<_>>()
    });
    assert!(counts[2].abs_diff(counts[0] / 2) < 5, "{counts:?}");

    // What nobody watches isn't encoded, and starts again with a keyframe.
    call.watch(0, false);
    wait(200).await;
    let first = || call.with(|seen| seen.tracks[0].frames.len());
    let (count, others) = (first(), call.count(true));
    assert_eq!(encoders(&player), 2);
    wait(600).await;
    assert_eq!(first(), count);
    assert!(call.count(true) > others + 10);
    call.watch(0, true);
    until("first again", || first() > count + 5).await;
    call.with(|seen| assert!(seen.tracks[0].frames[count].0.keyframe));
    player.stop().await;
}

#[tokio::test]
async fn tells_where_it_is_and_what_viewers_press() {
    let _turn = BUSY.acquire().await;
    let call = FakeCall::new();
    let (player, events) = player(&call);
    let wanted = PlayOptions {
        controls: vec!["next".into(), "pause".into(), "seek".into()],
        ..small()
    };
    player.play(file("film.mkv"), wanted, 1).await.unwrap();
    let manifest = call.manifest();
    assert_eq!(manifest["controls"], json!(["pause", "seek", "next"]));
    let states = |who: Option<&str>| -> Vec<(String, f64)> {
        call.with(|seen| {
            let told = seen.told.iter();
            let mine = told
                .filter(|(to, topic, _)| to.as_deref() == who && *topic == "slyng.stream.state");
            mine.map(|(.., state)| {
                assert!(state["duration"].as_f64().unwrap() > 1000.0);
                let position = state["position"].as_f64().unwrap();
                (state["state"].as_str().unwrap().into(), position)
            })
            .collect()
        })
    };
    until("playing", || {
        states(None).last().is_some_and(|last| last.0 == "playing")
    })
    .await;
    // It goes out a moment later.
    let last = async |who: Option<&str>, is_so: &dyn Fn(&(String, f64)) -> bool| {
        until("the state", || states(who).last().is_some_and(is_so)).await;
    };
    player.pause().unwrap();
    last(None, &|now| now.0 == "paused").await;
    player.seek(5000.0).unwrap();
    last(None, &|now| *now == ("paused".into(), 5000.0)).await;
    call.say("late", ASK_TOPIC, Value::Null);
    last(Some("late"), &|now| *now == ("paused".into(), 5000.0)).await;

    let press = |who: &str, action: &str, position: Value| {
        let control = json!({
            "type": "slyng.stream-control/0.1",
            "stream": manifest["stream"],
            "action": action,
            "position": position,
        });
        call.say(who, CONTROL_TOPIC, control);
    };
    events.lock().unwrap().clear();
    press("maren", "resume", Value::Null);
    press("maren", "seek", json!(3000));
    press("maren", "seek", json!(1e12));
    // Not offered, and nothing that makes sense.
    press("maren", "previous", Value::Null);
    press("maren", "stop", Value::Null);
    press("maren", "seek", json!(-1));
    press("maren", "seek", json!("1"));
    for _ in 0..20 {
        press("teo", "next", Value::Null);
    }
    let end = player.duration();
    let heard = std::mem::take(&mut *events.lock().unwrap());
    let seek = format!("maren seek {end:?}");
    assert_eq!(
        heard[..3],
        ["maren resume None", "maren seek Some(3000.0)", &seek]
    );
    assert_eq!(heard[3..], vec!["teo next None"; 10]);
    // It is up to the bot, so nothing has happened.
    assert_eq!(player.state(), PlayerState::Paused);
    player.stop().await;

    let wanted = options(json!({ "controls": ["dance"] }));
    let error = player.play(file("film.mkv"), wanted, 2).await.unwrap_err();
    assert_eq!(error.code, "invalid");
}

#[tokio::test]
async fn sends_subtitles_to_those_who_want_them() {
    let _turn = BUSY.acquire().await;
    let call = FakeCall::new();
    let (player, _) = player(&call);
    player.play(file("film.mkv"), versions(), 1).await.unwrap();
    let stream = call.manifest()["stream"].clone();
    let want = |who: &str, id: Option<&str>| {
        let want = json!({ "type": "slyng.stream-want/0.1", "stream": stream, "subtitles": id });
        call.say(who, WANT_TOPIC, want);
    };
    want("maren", Some("s1"));
    want("teo", Some("s2"));
    want("none", Some("s3"));
    wait(2300).await;
    let some = |who| {
        call.texts(who)
            .into_iter()
            .filter(|text| !text.is_empty())
            .collect::<Vec<_>>()
    };
    assert!(
        some("maren").ends_with(&["1".into(), "2".into()]),
        "{:?}",
        some("maren")
    );
    assert_eq!(some("teo"), ["From a file"]);
    assert!(call.texts("none").is_empty());
    player.seek(6100.0).unwrap();
    until("the seventh", || call.texts("maren").last().unwrap() == "6").await;
    want("maren", None);
    let count = call.texts("maren").len();
    wait(1200).await;
    assert_eq!(call.texts("maren").len(), count);

    call.say("late", ASK_TOPIC, Value::Null);
    until("an answer", || {
        call.with(|seen| seen.told.last().unwrap().0.as_deref() == Some("late"))
    })
    .await;
    player.stop().await;
    until("the end", || {
        call.with(|seen| seen.told.last().unwrap().2["type"] == "slyng.stream-end/0.1")
    })
    .await;
}

#[tokio::test]
async fn a_broadcast_is_read_and_encoded_once_for_all_its_calls() {
    let _turn = BUSY.acquire().await;
    let calls = [FakeCall::new(), FakeCall::new(), FakeCall::new()];
    let (tv, _) = broadcast();
    for own in &calls[..2] {
        tv.attach(&own.call).unwrap();
    }
    tv.play(file("film.mp4"), small(), 1).await.unwrap();
    wait(600).await;
    assert_eq!(encoders(&tv), 1);
    let (a, b) = (calls[0].pictures(), calls[1].pictures());
    assert!(a.len() > 10);
    // The very same pictures.
    assert!(a.iter().zip(&b).all(|(one, two)| Arc::ptr_eq(one, two)));

    // One that comes later starts with a keyframe, and asks for none.
    let late = &calls[2];
    tv.attach(&late.call).unwrap();
    until("the late one", || late.count(true) > 3).await;
    let first = &late.pictures()[0];
    assert!(first.keyframe);
    let all = calls[0].pictures();
    assert!(all.iter().position(|own| Arc::ptr_eq(own, first)).unwrap() > 5);
    let keyframes: Vec<_> = (0..all.len()).filter(|i| all[*i].keyframe).collect();
    assert!(
        keyframes.windows(2).all(|two| two[1] - two[0] == 60),
        "{keyframes:?}"
    );

    // One of them pauses, and comes back to where the others are.
    calls[0].call.pause().unwrap();
    assert_eq!(calls[0].call.player_state(), PlayerState::Paused);
    assert_eq!(calls[1].call.player_state(), PlayerState::Playing);
    wait(50).await;
    tokio::join!(calls[0].goes_on(false), calls[1].goes_on(true));
    let before = calls[0].count(true);
    calls[0].call.resume();
    until("the first again", || calls[0].count(true) > before + 5).await;
    let (own, others) = (calls[0].pictures(), calls[1].pictures());
    let is_shared = |own: &&Arc<Frame>| others.iter().any(|other| Arc::ptr_eq(own, other));
    assert!(own[before..].iter().find(is_shared).unwrap().keyframe);

    // Also if what it gets then is older than the picture it stood at.
    calls[0].call.pause().unwrap();
    for feed in &mut tv.lock().session.as_mut().unwrap().feeds {
        if feed.call == calls[0].call {
            feed.pictures[0].last_at = now() + 60_000.0;
        }
    }
    calls[0].call.resume();
    let before = calls[0].count(true);
    until("the first once more", || calls[0].count(true) > before + 20).await;
    let own = calls[0].pictures();
    assert!(own.windows(2).all(|two| two[1].time > two[0].time));
    assert!(!calls[0].call.can_seek());
    assert_eq!(code(calls[0].call.seek(1000.0)), "shared");

    // Trouble in one is not the others' business.
    calls[0].set_state(false, Note::Closed);
    assert_eq!(tv.calls().len(), 2);
    calls[1].goes_on(true).await;
    calls[2].call.stop().await;
    assert!(calls[2].open().is_empty());
    calls[1].goes_on(true).await;
    tv.stop().await;
}

#[tokio::test]
async fn encodes_what_anyone_watches_and_says_when_that_changes() {
    let _turn = BUSY.acquire().await;
    let (a, b) = (FakeCall::new(), FakeCall::new());
    let (tv, events) = broadcast();
    tv.attach(&a.call).unwrap();
    tv.attach(&b.call).unwrap();
    tv.play(file("film.mp4"), small(), 1).await.unwrap();
    until("both", || a.count(true) > 0 && b.count(true) > 0).await;
    a.watch(0, true);
    b.watch(0, true);
    a.watch(0, false);
    assert_eq!(encoders(&tv), 1);
    wait(100).await;
    let count = a.count(true);
    b.goes_on(true).await;
    assert_eq!(a.count(true), count);
    b.watch(0, false);
    assert_eq!(encoders(&tv), 0);
    assert!(!tv.is_watched(None));
    let at = tv.position();
    wait(300).await;
    assert!(tv.position() > at + 200.0);
    b.watch(0, true);
    assert_eq!(encoders(&tv), 1);
    assert!(tv.is_watched(Some(&b.call)) && !tv.is_watched(Some(&a.call)));
    let events = events.lock().unwrap().clone();
    let viewers: Vec<_> = events
        .iter()
        .filter(|own| own.starts_with("viewers"))
        .collect();
    assert_eq!(
        viewers,
        [
            "viewers true",
            "viewers true",
            "viewers false",
            "viewers false",
            "viewers true"
        ]
    );
    tv.stop().await;
}

#[tokio::test]
async fn is_controlled_from_anywhere_and_its_calls_follow() {
    let _turn = BUSY.acquire().await;
    let (tv, events) = broadcast();
    // Nobody is there, so it is only read.
    tv.play(file("film.mp4"), small(), 1).await.unwrap();
    assert!(tv.can_seek() && tv.can_pause());
    wait(300).await;
    assert_eq!(encoders(&tv), 0);
    let (a, b, alone) = (FakeCall::new(), FakeCall::new(), FakeCall::new());
    tv.attach(&a.call).unwrap();
    tv.attach(&b.call).unwrap();
    let (own, _) = player(&alone);
    own.play(file("film.mp4"), small(), 1).await.unwrap();
    until("pictures", || b.count(true) > 3).await;
    tv.pause().unwrap();
    wait(50).await;
    tokio::join!(a.goes_on(false), b.goes_on(false), alone.goes_on(true));
    tv.seek(15_000.0).unwrap();
    tv.resume();
    until("playing", || tv.state() == PlayerState::Playing).await;
    assert!(tv.position() >= 15_000.0 && own.position() < 10_000.0);
    a.set_state(false, Note::Closed);
    wait(200).await;
    b.goes_on(true).await;
    // Going back shows the picture, whoever comes on meanwhile.
    tv.seek(1000.0).unwrap();
    let late = FakeCall::new();
    tv.attach(&late.call).unwrap();
    wait(1500).await;
    tokio::join!(b.goes_on(true), late.goes_on(true));
    tv.play(file("film.mkv"), small(), 2).await.unwrap();
    assert_eq!(tv.source(), Some(2));
    wait(200).await;
    tokio::join!(b.goes_on(true), alone.goes_on(true));
    tv.stop().await;
    assert_eq!(b.call.player_state(), PlayerState::Idle);
    assert_eq!(tv.calls().len(), 2);
    let all = "buffering|source Some(1)|playing|attached|attached|paused|seeked 15000|buffering|playing|detached Some(\"left\")|buffering|seeked 1000|attached|playing|buffering|source Some(2)|playing|source None";
    assert_eq!(events.lock().unwrap().join("|"), all);
    own.stop().await;
}

#[tokio::test]
async fn a_call_goes_its_own_way_and_comes_back() {
    let _turn = BUSY.acquire().await;
    let (a, b) = (FakeCall::new(), FakeCall::new());
    let (tv, _) = broadcast();
    tv.attach(&a.call).unwrap();
    tv.attach(&b.call).unwrap();
    tv.play(file("film.mp4"), small(), 1).await.unwrap();
    let (own, events) = player(&a);
    let options = PlayOptions {
        start: tv.position() + 10_000.0,
        ..small()
    };
    own.play(file("film.mp4"), options, 1).await.unwrap();
    assert_eq!(tv.calls().len(), 1);
    assert!(!a.call.showing().unwrap().is_broadcast());
    assert!(own.position() > tv.position() + 8_000.0);
    a.call.seek(0.0).unwrap();
    b.goes_on(true).await;
    tv.attach(&a.call).unwrap();
    assert!(a.call.showing().unwrap().is_broadcast());
    // Its own player had nowhere else to go.
    assert_eq!(own.state(), PlayerState::Idle);
    assert!(events
        .lock()
        .unwrap()
        .ends_with(&["source None".into(), "detached None".into()]));
    wait(2500).await;
    a.goes_on(true).await;
    a.call.stop().await;
    assert_eq!(tv.calls().len(), 1);
    b.goes_on(true).await;
    tv.stop().await;
}

#[tokio::test]
async fn says_what_a_live_source_can_not_do() {
    let _turn = BUSY.acquire().await;
    let a = FakeCall::new();
    let (own, _) = player(&a);
    let source = input("-re -f lavfi -i testsrc2=size=320x180 -f lavfi -i sine");
    let options = PlayOptions {
        live: Some(true),
        ..small()
    };
    own.play(source, options, 1).await.unwrap();
    assert!(own.is_live() && !a.call.can_seek() && !a.call.can_pause());
    assert_eq!(code(a.call.pause()), "not_pausable");
    assert_eq!(code(a.call.seek(0.0)), "not_seekable");
    assert_eq!(a.call.player_state(), PlayerState::Playing);
    own.stop().await;
}

#[tokio::test]
async fn goes_on_with_the_sound_where_no_picture_is_left() {
    let _turn = BUSY.acquire().await;
    let made = Command::new("ffmpeg")
        .args("-loglevel error -y -i film.mp4 -c:v libx264 -preset ultrafast -g 900 -c:a copy -t 10 one.ts".split(' '))
        .current_dir(dir())
        .status();
    assert!(made.unwrap().success());
    let call = FakeCall::new();
    let (player, _) = player(&call);
    player.play(file("one.ts"), small(), 1).await.unwrap();
    player.seek(5000.0).unwrap();
    until("playing", || player.state() == PlayerState::Playing).await;
    assert!(player.position() >= 5000.0);
    player.stop().await;
}

/// Both with little sound left, where ffmpeg gets to the end of the picture, and
/// with more than we ever read ahead.
#[tokio::test]
async fn says_when_it_would_start_where_no_picture_is_left() {
    let _turn = BUSY.acquire().await;
    let made = Command::new("ffmpeg")
        .args("-loglevel error -y -f lavfi -i testsrc2=size=320x240:rate=25:duration=2 -f lavfi -i sine=duration=60 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac long.mp4".split(' '))
        .current_dir(dir())
        .status();
    assert!(made.unwrap().success());
    let call = FakeCall::new();
    let (player, _) = player(&call);
    for start in [5000.0, 58_000.0] {
        let options = PlayOptions { start, ..small() };
        let started = player.play(file("long.mp4"), options, 1);
        let error = tokio::time::timeout(Duration::from_secs(10), started).await;
        let error = error.unwrap().unwrap_err();
        assert_eq!(error.code, "source_failed");
        assert!(error.message.contains("no picture from here on"));
        assert_eq!(player.state(), PlayerState::Idle);
        let options = PlayOptions {
            start,
            ..sound_only()
        };
        player.play(file("long.mp4"), options, 2).await.unwrap();
        assert!(player.position() >= start);
    }
    player.stop().await;
}
