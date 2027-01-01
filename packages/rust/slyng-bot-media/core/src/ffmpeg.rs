//! Runs ffmpeg, which has to be installed, and reads what it makes of a source.

use std::collections::VecDeque;
use std::io;
use std::process::Stdio;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use regex_lite::Regex;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::{oneshot, watch};

use crate::error::PlayerError;
use crate::frame::{units, Codec};
use crate::opus::{PACKET_BYTES, PACKET_MS};
use crate::pipes::{Output, Pipes};
use crate::source::Bytes;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Picture {
    pub width: u32,
    pub height: u32,
    pub fps: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Version {
    pub codec: Codec,
    pub picture: Picture,
    /// Bits per second.
    pub bitrate: u32,
}

/// What ffmpeg calls the encoder for each format.
pub fn encoder_name(codec: Codec) -> &'static str {
    match codec {
        Codec::Opus => "libopus",
        Codec::Vp8 => "libvpx",
        Codec::Vp9 => "libvpx-vp9",
        Codec::H264 => "libx264",
    }
}

pub const QUIET: [&str; 5] = [
    "-hide_banner",
    "-nostdin",
    "-nostats",
    "-loglevel",
    "level+info",
];
/// Subtitles without any formatting, one after the other. Without the last part
/// one that is on already would move everything when starting later.
pub const AS_TEXT: [&str; 8] = [
    "-c:s",
    "text",
    "-flush_packets",
    "1",
    "-avoid_negative_ts",
    "disabled",
    "-f",
    "srt",
];

/// Made to fit without making small pictures bigger, with black bars where the
/// shape differs. The bars only fill up the shape, not the whole size: apps can
/// then show a small picture as big as they like.
fn fit(picture: Picture) -> String {
    let Picture { width, height, fps } = picture;
    let shape = format!("{width}/{height}");
    [
        "yadif=deint=interlaced".to_string(),
        // Old television has pixels that aren't square.
        "scale='trunc(iw*sar/2)*2':ih".to_string(),
        "setsar=1".to_string(),
        format!("scale='min(iw,{width})':'min(ih,{height})':force_original_aspect_ratio=decrease:force_divisible_by=2"),
        format!("pad='ceil(max(iw,ih*{shape})/2)*2':'ceil(max(ih,iw/({shape}))/2)*2':-1:-1"),
        format!("fps={fps}:start_time=0"),
    ]
    .join(",")
}

pub struct Decoding {
    /// Everything up to and including `-i`.
    pub input: Vec<String>,
    /// None for sound only.
    pub picture: Option<Picture>,
    /// The number of each sound track in the source, or None for the first there is.
    pub sounds: Vec<Option<u32>>,
    /// The same for subtitles. They have to be text.
    pub subtitles: Vec<u32>,
    /// Let ffmpeg pick, as picture and sound may come from different inputs.
    pub any_input: bool,
    /// Goes to ffmpeg's own input.
    pub stream: Option<Bytes>,
    pub ffmpeg: Option<String>,
    pub env: Vec<(&'static str, String)>,
}

/// Each output goes to the one of `names` with the same number.
fn arguments(options: &Decoding, names: &[String]) -> Vec<String> {
    let mut args: Vec<String> = QUIET.map(String::from).into();
    let mut add = |more: &[&str]| args.extend(more.iter().map(|arg| arg.to_string()));
    let mut names = names.iter();
    let mut name = || names.next().map_or("-", |name| name);
    add(&options.input.iter().map(|arg| &arg[..]).collect::<Vec<_>>());
    if let Some(picture) = options.picture {
        // Not `v`, which would take the cover of an album for a film.
        add(if options.any_input {
            &["-an", "-sn", "-dn"]
        } else {
            &["-map", "0:V:0"]
        });
        add(&["-vf", &fit(picture), "-pix_fmt", "yuv420p"]);
        add(&["-flush_packets", "1", "-f", "yuv4mpegpipe", name()]);
    }
    for index in &options.sounds {
        match index {
            Some(index) => add(&["-map", &format!("0:{index}")]),
            None if options.any_input => add(&["-vn", "-sn", "-dn"]),
            None => add(&["-map", "0:a:0"]),
        }
        // Fills gaps with silence, so that counting samples tells the time.
        add(&["-af", "aresample=48000:async=1:first_pts=0"]);
        add(&["-ac", "2", "-flush_packets", "1", "-f", "s16le", name()]);
    }
    for index in &options.subtitles {
        add(&["-map", &format!("0:{index}")]);
        add(&AS_TEXT);
        add(&[name()]);
    }
    args
}

fn encoder_arguments(version: &Version) -> Vec<String> {
    let Version {
        codec,
        picture: Picture { width, height, fps },
        bitrate,
    } = version;
    let (rate, size) = (bitrate.to_string(), format!("scale={width}:{height}"));
    // ffmpeg can't make a keyframe when someone asks for one, so whoever joins
    // waits up to two seconds for the picture.
    let (fps, gop) = (fps.to_string(), (fps * 2.0).round().to_string());
    let mut args: Vec<&str> = QUIET.into();
    args.extend([
        "-probesize",
        "32",
        "-r",
        &fps,
        "-f",
        "yuv4mpegpipe",
        "-i",
        "pipe:0",
    ]);
    args.extend([
        "-vf",
        &size,
        "-fps_mode",
        "passthrough",
        "-c:v",
        encoder_name(*codec),
    ]);
    args.extend(["-b:v", &rate, "-maxrate", &rate, "-bufsize", &rate]);
    args.extend(["-g", &gop, "-flush_packets", "1"]);
    const VPX: [&str; 8] = [
        "-deadline",
        "realtime",
        "-cpu-used",
        "8",
        "-threads",
        "4",
        "-lag-in-frames",
        "0",
    ];
    match codec {
        Codec::Vp8 => {
            args.extend(VPX);
            args.extend(["-auto-alt-ref", "0", "-error-resilient", "1", "-f", "ivf"]);
        }
        Codec::Vp9 => {
            args.extend(VPX);
            args.extend(["-row-mt", "1", "-tile-columns", "2"]);
            args.extend(["-error-resilient", "1", "-f", "ivf"]);
        }
        // What every browser can play, with a mark in front of each picture.
        _ => args.extend([
            "-preset",
            "veryfast",
            "-tune",
            "zerolatency",
            "-profile:v",
            "baseline",
            "-x264-params",
            "aud=1:scenecut=0",
            "-f",
            "h264",
        ]),
    }
    args.push("pipe:1");
    args.into_iter().map(String::from).collect()
}

/// Refused for the names in a playlist.
pub fn is_picky(problem: &str) -> bool {
    problem.contains("allowed_extensions") || problem.contains("allowed_segment_extensions")
}

/// Keeps the end of what ffmpeg says.
#[derive(Default)]
struct Log(VecDeque<String>);

impl Log {
    fn add(&mut self, line: &str) {
        let is_bad = ["[error]", "[fatal]", "[panic]"]
            .iter()
            .any(|level| line.contains(level));
        if !is_bad {
            return;
        }
        static MARKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[[^\]]*\]\s*").unwrap());
        let text = MARKS.replace_all(line, "").trim().to_string();
        if text.is_empty() || self.0.contains(&text) {
            return;
        }
        self.0.push_back(text);
        if self.0.len() > 3 {
            self.0.pop_front();
        }
    }

    /// Addresses may have someone's password in them, so they don't get passed on.
    fn explain(&self, code: Option<i32>) -> String {
        static ADDRESS: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r#"(?i)\b[a-z][a-z0-9+.-]*://[^\s'",]+"#).unwrap());
        let text = Vec::from(self.0.clone()).join("; ");
        if text.is_empty() {
            return match code {
                Some(code) => format!("exit code {code}"),
                None => "it was stopped".into(),
            };
        }
        ADDRESS.replace_all(&text, "…").into_owned()
    }
}

/// ffmpeg isn't there, or isn't what we think it is.
fn not_started(error: &io::Error) -> PlayerError {
    if error.kind() != io::ErrorKind::NotFound {
        let message = format!("ffmpeg could not be started: {error}");
        return PlayerError::new("source_failed", message);
    }
    let how = match std::env::consts::OS {
        "macos" => "brew install ffmpeg",
        "windows" => "winget install ffmpeg",
        "linux" => "sudo apt install ffmpeg, or the same with the package manager you have",
        _ => "see https://ffmpeg.org/download.html",
    };
    let message = format!(
        "ffmpeg is needed to play anything and wasn't found. Install it ({how}) and try again"
    );
    PlayerError::new("ffmpeg_missing", message)
}

fn command(program: &str, env: &[(&'static str, String)]) -> Command {
    let mut command = Command::new(program);
    // Some systems have `HTTP_PROXY` as well, which would go first.
    for (name, _) in std::env::vars_os() {
        let is_ours = |(own, _): &(&str, String)| name.eq_ignore_ascii_case(own);
        if env.iter().any(is_ours) {
            command.env_remove(&name);
        }
    }
    command
        .envs(env.iter().map(|(name, value)| (name, value)))
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // Without a window.
    command
}

/// Runs ffmpeg or ffprobe to the end, for something that doesn't take long.
/// Gives what it wrote, and what it complained about if it failed.
pub async fn run_once(
    program: &str,
    args: &[String],
    env: &[(&'static str, String)],
) -> Result<(String, Option<String>), PlayerError> {
    const MAX_BYTES: u64 = 8 * 1024 * 1024;
    let mut child = command(program, env)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|error| not_started(&error))?;
    let (stdout, stderr) = (child.stdout.take(), child.stderr.take());
    let work = async {
        let mut out = Vec::new();
        let mut log = Log::default();
        let read = async {
            let Some(stdout) = stdout else { return };
            let _ = stdout.take(MAX_BYTES + 1).read_to_end(&mut out).await;
        };
        tokio::join!(read, lines(stderr, |line| log.add(line)));
        let status = child.wait().await.ok();
        (out, log, status)
    };
    let Ok((out, log, status)) = tokio::time::timeout(Duration::from_secs(30), work).await else {
        return Ok((String::new(), Some("it took too long".into())));
    };
    let problem = if out.len() as u64 > MAX_BYTES {
        Some("there is too much in it".into())
    } else if status.is_some_and(|status| status.success()) {
        None
    } else {
        Some(log.explain(status.and_then(|status| status.code())))
    };
    Ok((String::from_utf8_lossy(&out).into_owned(), problem))
}

/// ffmpeg ends some lines with a carriage return only.
async fn lines(from: Option<impl AsyncRead + Unpin>, mut each: impl FnMut(&str)) {
    let Some(from) = from else { return };
    let mut from = BufReader::new(from);
    let mut line = Vec::new();
    let mut buffer = [0; 4096];
    while let Ok(length @ 1..) = from.read(&mut buffer).await {
        for byte in &buffer[..length] {
            if !matches!(byte, b'\n' | b'\r') {
                if line.len() < 8000 {
                    line.push(*byte);
                }
                continue;
            }
            each(&String::from_utf8_lossy(&line));
            line.clear();
        }
    }
    each(&String::from_utf8_lossy(&line));
}

/// What is known about a source while it is being read.
#[derive(Clone, Debug, Default)]
pub struct Found {
    /// Set once known: in milliseconds, or None for something live.
    pub duration: Option<Option<f64>>,
    pub video: bool,
    pub audio: bool,
    /// Set once ffmpeg is gone, with what it complained about if it failed.
    pub exited: Option<Option<String>>,
}

fn note(line: &str, found: &mut Found) {
    if line.contains("Stream #") && !line.contains("(attached pic)") {
        found.video |= line.contains(": Video: ");
        found.audio |= line.contains(": Audio: ");
    }
    static LENGTH: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"Duration: (?:N/A|(\d+):(\d+):([\d.]+))").unwrap());
    if let (None, Some(said)) = (&found.duration, LENGTH.captures(line)) {
        let number = |i| {
            said.get(i)
                .and_then(|part| part.as_str().parse::<f64>().ok())
        };
        let parts = (number(1), number(2), number(3));
        found.duration = Some(match parts {
            (Some(h), Some(m), Some(s)) => Some(((h * 60.0 + m) * 60.0 + s) * 1000.0),
            _ => None,
        });
    }
}

/// A running ffmpeg that takes a source apart. Gone when this is dropped.
pub struct Decoder {
    pub found: watch::Receiver<Found>,
    kill: Mutex<Option<oneshot::Sender<String>>>,
}

impl Decoder {
    /// `reason` is what it will have complained about.
    pub fn kill(&self, reason: &str) {
        if let Some(kill) = self.kill.lock().unwrap().take() {
            let _ = kill.send(reason.into());
        }
    }

    /// Waits until this is known.
    pub async fn until<T>(&self, known: impl Fn(&Found) -> Option<T>) -> Option<T> {
        let mut found = self.found.clone();
        let found = found.wait_for(|found| known(found).is_some()).await.ok()?;
        known(&found)
    }
}

/// What comes out, in the order of `Decoding`.
pub struct Outputs {
    pub pictures: Option<Output>,
    pub sounds: Vec<Output>,
    pub subtitles: Vec<Output>,
}

pub fn decode(mut options: Decoding) -> Result<(Arc<Decoder>, Outputs), PlayerError> {
    let count =
        usize::from(options.picture.is_some()) + options.sounds.len() + options.subtitles.len();
    let pipes = Pipes::new(count).map_err(|error| not_started(&error))?;
    let names: Vec<_> = (0..count).map(|index| pipes.name(index)).collect();
    let args = arguments(&options, &names);
    let mut command = command(options.ffmpeg.as_deref().unwrap_or("ffmpeg"), &options.env);
    let stream = options.stream.take();
    command
        .stdin(if stream.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::null());
    let mut outputs = pipes.hand_over(&mut command).into_iter();
    let mut child = command
        .args(args)
        .spawn()
        .map_err(|error| not_started(&error))?;
    // Our copies of its ends go with it, or reading would never come to an end.
    drop(command);
    let feeding = stream.zip(child.stdin.take()).map(|(mut from, mut to)| {
        // It stops reading when it has enough.
        tokio::spawn(async move { tokio::io::copy(&mut from, &mut to).await })
    });

    let (tell, found) = watch::channel(Found::default());
    let (kill, killed) = oneshot::channel::<String>();
    tokio::spawn(async move {
        let mut log = Log::default();
        let stderr = child.stderr.take();
        let listen = lines(stderr, |line| {
            log.add(line);
            let mut next = tell.borrow().clone();
            note(line, &mut next);
            tell.send_if_modified(|found| {
                let is_new = found.duration != next.duration
                    || found.video != next.video
                    || found.audio != next.audio;
                *found = next;
                is_new
            });
        });
        let reason = {
            let mut listen = std::pin::pin!(listen);
            tokio::select! {
                () = &mut listen => None,
                reason = killed => {
                    let _ = child.start_kill();
                    listen.await;
                    Some(reason.unwrap_or_default())
                }
            }
        };
        let status = child.wait().await.ok();
        if let Some(feeding) = feeding {
            feeding.abort();
        }
        let is_fine = status.is_some_and(|status| status.success());
        let problem = match reason {
            _ if is_fine => None,
            Some(reason) => Some(reason),
            None => Some(log.explain(status.and_then(|status| status.code()))),
        };
        tell.send_modify(|found| {
            found.duration.get_or_insert(None);
            found.exited = Some(problem);
        });
    });
    let decoder = Decoder {
        found,
        kill: Mutex::new(Some(kill)),
    };
    let outputs = Outputs {
        pictures: options.picture.and_then(|_| outputs.next()),
        sounds: outputs.by_ref().take(options.sounds.len()).collect(),
        subtitles: outputs.collect(),
    };
    Ok((Arc::new(decoder), outputs))
}

/// How big bare pictures are, and the line an encoder needs first.
#[derive(Clone, Debug)]
pub struct RawSize {
    pub width: u32,
    pub height: u32,
    pub header: Arc<Vec<u8>>,
}

/// Bare pictures, each with a line of text in front.
pub struct RawPictures {
    from: BufReader<Output>,
    length: usize,
    /// How long each is, in milliseconds.
    each: f64,
    count: u64,
    first: Option<(Vec<u8>, f64)>,
}

impl RawPictures {
    /// None without any picture, also if the line at the start is there.
    pub async fn open(output: Output) -> Option<(Self, RawSize)> {
        let mut from = BufReader::with_capacity(1 << 16, output);
        let mut header = Vec::new();
        while header.last() != Some(&b'\n') {
            header.push(from.read_u8().await.ok()?);
        }
        let text = String::from_utf8_lossy(&header).into_owned();
        let value = |name: char| {
            text.split_whitespace()
                .find_map(|part| part.strip_prefix(name))
        };
        let (width, height): (u32, u32) = (value('W')?.parse().ok()?, value('H')?.parse().ok()?);
        let (fps, per) = value('F')?.split_once(':')?;
        let (fps, per): (f64, f64) = (fps.parse().ok()?, per.parse().ok()?);
        let size = |w: u32, h: u32| w as usize * h as usize;
        let colours = size(width.div_ceil(2), height.div_ceil(2));
        let mut pictures = Self {
            from,
            length: "FRAME\n".len() + size(width, height) + 2 * colours,
            each: 1000.0 * per / fps,
            count: 0,
            first: None,
        };
        pictures.first = Some(pictures.next().await?);
        let size = RawSize {
            width,
            height,
            header: Arc::new(header),
        };
        Some((pictures, size))
    }

    /// With its line, which is always the same, so it can go on as it is.
    pub async fn next(&mut self) -> Option<(Vec<u8>, f64)> {
        if let Some(first) = self.first.take() {
            return Some(first);
        }
        let mut data = Vec::with_capacity(self.length);
        let mut from = (&mut self.from).take(self.length as u64);
        while data.len() < self.length {
            if from.read_buf(&mut data).await.ok()? == 0 {
                return None;
            }
        }
        let time = self.count as f64 * self.each;
        self.count += 1;
        Some((data, time))
    }
}

/// Bare samples, in pieces of 20 ms. The last one is filled up with silence.
pub struct Samples {
    from: BufReader<Output>,
    count: u64,
    is_over: bool,
}

impl Samples {
    pub fn new(output: Output) -> Self {
        Self {
            from: BufReader::with_capacity(1 << 16, output),
            count: 0,
            is_over: false,
        }
    }

    pub async fn next(&mut self) -> Option<(Vec<u8>, f64)> {
        let mut data = Vec::with_capacity(PACKET_BYTES);
        while data.len() < PACKET_BYTES && !self.is_over {
            let mut from = (&mut self.from).take((PACKET_BYTES - data.len()) as u64);
            self.is_over = from.read_buf(&mut data).await.unwrap_or(0) == 0;
        }
        if data.is_empty() {
            return None;
        }
        data.resize(PACKET_BYTES, 0);
        let time = (self.count * PACKET_MS as u64) as f64;
        self.count += 1;
        Some((data, time))
    }
}

/// A running ffmpeg that makes one version of bare pictures.
pub struct Encoding {
    child: Child,
    pub input: ChildStdin,
    pub frames: EncodedFrames,
}

pub fn encode(version: &Version, ffmpeg: Option<&str>) -> Result<Encoding, PlayerError> {
    let mut child = command(ffmpeg.unwrap_or("ffmpeg"), &[])
        .args(encoder_arguments(version))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|error| not_started(&error))?;
    let (Some(input), Some(output)) = (child.stdin.take(), child.stdout.take()) else {
        return Err(not_started(&io::Error::other("no pipes")));
    };
    let frames = EncodedFrames {
        from: BufReader::with_capacity(1 << 16, output),
        is_h264: version.codec == Codec::H264,
        has_begun: false,
        held: Vec::new(),
    };
    Ok(Encoding {
        child,
        input,
        frames,
    })
}

impl Encoding {
    /// The child to wait for, and everything else.
    pub fn split(self) -> (Stopping, ChildStdin, EncodedFrames) {
        (Stopping(self.child), self.input, self.frames)
    }
}

pub struct Stopping(Child);

impl Stopping {
    /// Waits until it stops by itself, and says what it complained about.
    pub async fn why(mut self) -> String {
        let mut log = Log::default();
        lines(self.0.stderr.take(), |line| log.add(line)).await;
        log.explain(self.0.wait().await.ok().and_then(|status| status.code()))
    }
}

/// One for each picture that went in, in the same order.
pub struct EncodedFrames {
    from: BufReader<ChildStdout>,
    is_h264: bool,
    has_begun: bool,
    held: Vec<u8>,
}

impl EncodedFrames {
    pub async fn next(&mut self) -> Option<Vec<u8>> {
        if self.is_h264 {
            return self.next_h264().await;
        }
        if !std::mem::replace(&mut self.has_begun, true) {
            let mut header = [0; 32];
            self.from.read_exact(&mut header).await.ok()?;
        }
        let mut head = [0; 12];
        self.from.read_exact(&mut head).await.ok()?;
        let length = u32::from_le_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let mut data = vec![0; length];
        self.from.read_exact(&mut data).await.ok()?;
        Some(data)
    }

    /// The encoder marks where each picture starts, so one is whole when the
    /// next begins.
    async fn next_h264(&mut self) -> Option<Vec<u8>> {
        const MARK: [u8; 5] = [0, 0, 0, 1, 9];
        let mut searched = 1;
        loop {
            let rest = self.held.get(searched..).unwrap_or_default();
            if let Some(at) = rest.windows(MARK.len()).position(|five| five == MARK) {
                let next = self.held.split_off(searched + at);
                return Some(bare_h264(&std::mem::replace(&mut self.held, next)));
            }
            searched = self.held.len().saturating_sub(MARK.len() - 1).max(1);
            if self.from.read_buf(&mut self.held).await.ok()? == 0 {
                let last = std::mem::take(&mut self.held);
                return (!last.is_empty()).then(|| bare_h264(&last));
            }
        }
    }
}

/// Without marks and notes, and with four bytes in front of every unit.
fn bare_h264(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len() + 8);
    for (from, to) in units(data) {
        if !matches!(data[from] & 0x1f, 6 | 9) {
            out.extend([0, 0, 0, 1]);
            out.extend_from_slice(&data[from..to]);
        }
    }
    out
}

pub async fn write_all(input: &mut ChildStdin, data: &[u8]) -> bool {
    input.write_all(data).await.is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_what_went_wrong_without_addresses() {
        let mut log = Log::default();
        log.add("[https @ 0x1] [error] HTTP error 404 for http://u:secret@a.example/x");
        log.add("[https @ 0x1] [info] Opening");
        for _ in 0..4 {
            log.add("[in#0 @ 0x2] [fatal] Error opening input: Server returned 404");
        }
        let text = "HTTP error 404 for … Error opening input: Server returned 404";
        assert_eq!(log.explain(Some(1)), text);
        assert_eq!(Log::default().explain(Some(7)), "exit code 7");
    }

    #[test]
    fn finds_out_about_the_source() {
        let mut found = Found::default();
        note("  Duration: 01:02:03.50, start: 0.000000", &mut found);
        note("  Stream #0:0: Video: png (attached pic)", &mut found);
        note("  Stream #0:1(eng): Audio: aac (LC), 48000 Hz", &mut found);
        assert_eq!(found.duration, Some(Some(3_723_500.0)));
        assert!(found.audio && !found.video);
        let mut live = Found::default();
        note("  Duration: N/A, start: 1.4, bitrate: N/A", &mut live);
        assert_eq!(live.duration, Some(None));
    }

    #[test]
    fn leaves_notes_out_of_h264() {
        let frame = [0, 0, 0, 1, 9, 16, 0, 0, 1, 6, 5, 0, 0, 1, 0x65, 7, 7];
        assert_eq!(bare_h264(&frame), [0, 0, 0, 1, 0x65, 7, 7]);
    }

    #[tokio::test]
    async fn takes_a_film_apart_and_makes_versions_of_it() {
        let input = "-f lavfi -i testsrc2=s=320x180:r=25:d=1 -f lavfi -i sine=d=1";
        let picture = Picture {
            width: 1280,
            height: 720,
            fps: 25.0,
        };
        let (decoder, outputs) = decode(Decoding {
            input: input.split(' ').map(String::from).collect(),
            picture: Some(picture),
            sounds: vec![None, None],
            subtitles: Vec::new(),
            any_input: true,
            stream: None,
            ffmpeg: None,
            env: Vec::new(),
        })
        .unwrap();
        let (mut pictures, size) = RawPictures::open(outputs.pictures.unwrap()).await.unwrap();
        assert_eq!((size.width, size.height), (320, 180));
        let sounds = outputs.sounds.into_iter().map(|output| {
            tokio::spawn(async move {
                let mut samples = Samples::new(output);
                let mut last = 0.0;
                while let Some((data, time)) = samples.next().await {
                    assert_eq!(data.len(), PACKET_BYTES);
                    last = time;
                }
                last
            })
        });
        let sounds: Vec<_> = sounds.collect();
        let mut raw = Vec::new();
        while let Some((data, time)) = pictures.next().await {
            assert_eq!(time, raw.len() as f64 * 40.0);
            raw.push(data);
        }
        assert_eq!(raw.len(), 25);
        for sound in sounds {
            assert!((960.0..1100.0).contains(&sound.await.unwrap()));
        }
        assert_eq!(
            decoder.until(|found| found.exited.clone()).await,
            Some(None)
        );
        for codec in [Codec::Vp8, Codec::Vp9, Codec::H264] {
            let picture = Picture {
                width: 160,
                height: 90,
                fps: 25.0,
            };
            let version = Version {
                codec,
                picture,
                bitrate: 200_000,
            };
            let (why, mut input, mut frames) = encode(&version, None).unwrap().split();
            assert!(write_all(&mut input, &size.header).await);
            let raw = raw.clone();
            tokio::spawn(async move {
                for data in raw {
                    assert!(write_all(&mut input, &data).await);
                }
            });
            let mut count = 0;
            while let Some(data) = frames.next().await {
                let at = std::time::Instant::now();
                let frame = crate::Frame::new(codec, data, 0.0, at).unwrap();
                assert_eq!(frame.keyframe, count == 0, "{codec:?} {count}");
                count += 1;
            }
            assert_eq!(count, 25, "{codec:?}: {}", why.why().await);
        }
    }

    #[tokio::test]
    async fn says_that_ffmpeg_is_missing() {
        let found = run_once("/nowhere/ffmpeg", &[], &[]).await;
        assert_eq!(found.unwrap_err().code, "ffmpeg_missing");
    }
}
