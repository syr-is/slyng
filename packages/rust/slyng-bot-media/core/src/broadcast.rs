//! Encodes something once, for any number of calls.

use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::process::Command;
use tokio::sync::{broadcast, watch};

use crate::frame::{with_start_codes, Codec, Frame};
use crate::mkv;

/// A call that falls this many frames behind leaves some out. About 3 seconds.
const QUEUE: usize = 256;
const HEAD_START: Duration = Duration::from_millis(200);

#[derive(Clone, Debug)]
pub struct Track {
    pub name: String,
    pub codec: Codec,
    pub width: u32,
    pub height: u32,
    pub bitrate: u32,
}

pub struct Broadcast {
    pub tracks: Arc<[Track]>,
    pub(crate) frames: broadcast::Sender<Arc<Frame>>,
    stop: watch::Sender<bool>,
}

impl Broadcast {
    /// The test picture in each of these formats, and a tone.
    pub fn test_picture(codecs: &[Codec], bitrate: u32) -> std::io::Result<Self> {
        let (width, height) = (1280, 720);
        let mut args: Vec<String> = [
            "-hide_banner -nostdin -loglevel error",
            "-re -f lavfi -i testsrc2=size=1280x720:rate=30",
            "-re -f lavfi -i sine=frequency=440:sample_rate=48000",
        ]
        .join(" ")
        .split(' ')
        .map(String::from)
        .collect();
        let mut tracks = Vec::new();
        for (i, codec) in codecs.iter().filter(|codec| codec.is_video()).enumerate() {
            args.extend(["-map".into(), "0:v".into()]);
            let (encoder, settings) = match codec {
                Codec::H264 => ("libx264", "-preset veryfast -tune zerolatency -profile baseline -x264-params scenecut=0:repeat-headers=1"),
                Codec::Vp9 => ("libvpx-vp9", "-deadline realtime -cpu-used 8 -threads 4 -lag-in-frames 0 -row-mt 1 -tile-columns 2 -error-resilient 1"),
                _ => ("libvpx", "-deadline realtime -cpu-used 8 -threads 4 -lag-in-frames 0 -auto-alt-ref 0 -error-resilient 1"),
            };
            args.extend([format!("-c:v:{i}"), encoder.into()]);
            let (mut name, mut is_name) = (String::new(), true);
            for word in settings.split(' ') {
                // Options only for this output stream.
                if is_name {
                    name = format!("{word}:v:{i}");
                } else {
                    args.extend([name.clone(), word.into()]);
                }
                is_name = !is_name;
            }
            tracks.push(Track {
                name: format!("v{i}"),
                codec: *codec,
                width,
                height,
                bitrate,
            });
        }
        let bits = bitrate.to_string();
        for option in ["-b:v", "-maxrate", "-bufsize"] {
            args.extend([option.into(), bits.clone()]);
        }
        args.extend(
            "-pix_fmt yuv420p -g 60 -map 1:a -c:a libopus -b:a 96k -ac 2 -frame_duration 20 \
             -f matroska -live 1 -cluster_time_limit 1 -flush_packets 1 pipe:1"
                .split_whitespace()
                .map(String::from),
        );
        tracks.push(Track {
            name: "a0".into(),
            codec: Codec::Opus,
            width: 0,
            height: 0,
            bitrate: 96_000,
        });
        Self::run(args, tracks.into())
    }

    fn run(args: Vec<String>, tracks: Arc<[Track]>) -> std::io::Result<Self> {
        let mut child = Command::new("ffmpeg")
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        let (frames, _) = broadcast::channel(QUEUE);
        let (stop, mut stopped) = watch::channel(false);
        let output = child.stdout.take().expect("it was asked for");
        let codecs: Vec<_> = tracks.iter().map(|track| track.codec).collect();
        let sender = frames.clone();
        tokio::spawn(async move {
            let _child = child;
            let mut reader = mkv::Reader::new(tokio::io::BufReader::with_capacity(1 << 16, output));
            let mut start = None;
            loop {
                let block = tokio::select! {
                    block = reader.next() => block,
                    _ = stopped.changed() => break,
                };
                let Ok(block) = block else { break };
                let start = *start.get_or_insert_with(|| Instant::now() + HEAD_START);
                let at = start + Duration::from_millis(block.time);
                let codec = codecs[block.track];
                let data = match codec {
                    Codec::H264 => with_start_codes(&block.data),
                    _ => block.data,
                };
                tokio::time::sleep_until(at.into()).await;
                if let Some(frame) = Frame::new(block.track, codec, data, block.time, at) {
                    let _ = sender.send(Arc::new(frame));
                }
            }
        });
        Ok(Self {
            tracks,
            frames,
            stop,
        })
    }

    pub fn stop(&self) {
        let _ = self.stop.send(true);
    }
}

impl Drop for Broadcast {
    fn drop(&mut self) {
        self.stop();
    }
}
