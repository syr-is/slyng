//! Says what is in a file or at an address, before playing it. The same as
//! `probe.ts` of `@slyng/bot`, which has its own.

use std::path::Path;

use serde_json::{json, Value};

use crate::error::PlayerError;
use crate::ffmpeg::{is_picky, run_once};
use crate::source::{open_input, PlaySource, SourceOptions};

const PICTURES: [&str; 5] = [
    "dvd_subtitle",
    "dvb_subtitle",
    "hdmv_pgs_subtitle",
    "xsub",
    "dvb_teletext",
];

/// Codes of three letters for languages that have one of two, which browsers
/// know. Three letters, then two.
const SHORTER: &str = include_str!("languages.txt");

fn language_tag(code: &str) -> String {
    let code = code.to_ascii_lowercase().replace('_', "-");
    let mut parts = code.split('-');
    let first = parts.next().unwrap_or_default();
    if !(2..=8).contains(&first.len()) || !first.bytes().all(|byte| byte.is_ascii_lowercase()) {
        return "und".into();
    }
    let mut known = SHORTER.split_whitespace();
    let shorter = known.find(|known| first.len() == 3 && known.starts_with(first));
    let mut tag = shorter.map_or(first, |known| &known[3..]).to_string();
    for part in parts {
        let is_fine = part.bytes().all(|byte| byte.is_ascii_alphanumeric());
        if !is_fine || !(2..=8).contains(&part.len()) {
            return "und".into();
        }
        tag.push('-');
        match part.len() {
            2 => tag.push_str(&part.to_ascii_uppercase()),
            4 => {
                tag.push_str(&part[..1].to_ascii_uppercase());
                tag.push_str(&part[1..]);
            }
            _ => tag.push_str(part),
        }
    }
    tag
}

fn rate(fraction: &str) -> f64 {
    let (top, bottom) = fraction.split_once('/').unwrap_or((fraction, "1"));
    match (top.parse::<f64>(), bottom.parse::<f64>()) {
        (Ok(top), Ok(bottom)) if bottom != 0.0 => (top / bottom * 100.0).round() / 100.0,
        _ => 0.0,
    }
}

fn read(probed: &str) -> Value {
    let probed: Value = serde_json::from_str(probed).unwrap_or_default();
    let text =
        |own: &Value, name: &str, usual: &str| own[name].as_str().unwrap_or(usual).to_string();
    let is = |stream: &Value, what: &str| stream["disposition"][what].as_i64().unwrap_or(0) != 0;
    let about = |stream: &Value| {
        json!({
            "index": stream["index"],
            "codec": text(stream, "codec_name", "unknown"),
            "language": language_tag(&text(&stream["tags"], "language", "und")),
            "label": text(&stream["tags"], "title", ""),
        })
    };
    let (mut video, mut audio, mut subtitles) = (Vec::new(), Vec::new(), Vec::new());
    for stream in probed["streams"].as_array().into_iter().flatten() {
        let mut own = about(stream);
        match stream["codec_type"].as_str() {
            Some("video") if !is(stream, "attached_pic") => video.push(json!({
                "index": own["index"],
                "codec": own["codec"],
                "width": stream["width"].as_u64().unwrap_or(0),
                "height": stream["height"].as_u64().unwrap_or(0),
                "fps": rate(stream["avg_frame_rate"].as_str().unwrap_or("0/0")),
            })),
            Some("audio") => {
                let kinds = [
                    ("comment", "commentary"),
                    ("visual_impaired", "description"),
                    ("dub", "dub"),
                ];
                let kind = kinds.iter().find(|(name, _)| is(stream, name));
                own["kind"] = kind.map_or("main", |(_, kind)| kind).into();
                own["channels"] = stream["channels"].as_u64().unwrap_or(0).into();
                audio.push(own);
            }
            Some("subtitle") => {
                let kinds = [("forced", "forced"), ("hearing_impaired", "captions")];
                let kind = kinds.iter().find(|(name, _)| is(stream, name));
                own["kind"] = kind.map_or("subtitles", |(_, kind)| kind).into();
                own["text"] = (!PICTURES.contains(&own["codec"].as_str().unwrap_or(""))).into();
                subtitles.push(own);
            }
            _ => {}
        }
    }
    let duration = probed["format"]["duration"].as_str();
    let duration = duration.and_then(|seconds| seconds.parse::<f64>().ok());
    json!({
        "duration": duration.map(|seconds| (seconds * 1000.0).round()),
        "video": video,
        "audio": audio,
        "subtitles": subtitles,
    })
}

/// The same rules apply as for playing it. `MediaInfo` of `@slyng/bot` as JSON.
pub async fn probe(source: String, options: &SourceOptions) -> Result<Value, PlayerError> {
    let input = open_input(PlaySource::Address(source), options).await?;
    // It comes with ffmpeg, and lies next to it.
    let ffmpeg = Path::new(options.ffmpeg.as_deref().unwrap_or("ffmpeg"));
    let name = ffmpeg.file_name().unwrap_or_default().to_string_lossy();
    let program = ffmpeg.with_file_name(name.replace("ffmpeg", "ffprobe"));
    let program = program.to_string_lossy();
    let arguments = |tolerant| {
        let show = "-hide_banner -loglevel level+error -of json -show_streams -show_format";
        let mut args: Vec<String> = show.split(' ').map(String::from).collect();
        args.extend(input.args(0.0, tolerant));
        args
    };
    let ([strict, tolerant], env) = ([false, true].map(arguments), input.env.clone());
    drop(input);
    let (mut out, mut problem) = run_once(&program, &strict, &env).await?;
    if problem.as_deref().is_some_and(is_picky) {
        (out, problem) = run_once(&program, &tolerant, &env).await?;
    }
    match problem {
        Some(problem) => {
            let message = format!("This can't be opened: {problem}");
            Err(PlayerError::new("source_failed", message))
        }
        None => Ok(read(&out)),
    }
}

/// Those of `probe.test.ts`.
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_the_codes_of_languages() {
        let codes = [
            "eng",
            "ger",
            "fre",
            "pt_br",
            "und",
            "!?",
            "zh-hant-tw",
            "tlh",
        ];
        let tags = ["en", "de", "fr", "pt-BR", "und", "und", "zh-Hant-TW", "tlh"];
        assert_eq!(codes.map(language_tag), tags);
    }

    #[test]
    fn says_what_is_in_a_file() {
        let streams = json!({ "format": { "duration": "2.005" }, "streams": [
            { "index": 0, "codec_type": "video", "codec_name": "h264", "width": 320, "height": 240,
              "avg_frame_rate": "30000/1001" },
            { "index": 1, "codec_type": "video", "disposition": { "attached_pic": 1 } },
            { "index": 2, "codec_type": "audio", "codec_name": "opus", "channels": 2,
              "disposition": { "comment": 1 }, "tags": { "language": "eng", "title": "The director" } },
            { "index": 3, "codec_type": "subtitle", "codec_name": "hdmv_pgs_subtitle" },
        ] });
        assert_eq!(
            read(&streams.to_string()),
            json!({
                "duration": 2005.0,
                "video": [{ "index": 0, "codec": "h264", "width": 320, "height": 240, "fps": 29.97 }],
                "audio": [{ "index": 2, "codec": "opus", "channels": 2, "language": "en",
                            "label": "The director", "kind": "commentary" }],
                "subtitles": [{ "index": 3, "codec": "hdmv_pgs_subtitle", "language": "und",
                                "label": "", "kind": "subtitles", "text": false }],
            })
        );
    }

    #[tokio::test]
    async fn opens_nothing_that_the_player_would_not() {
        let found = probe("/etc/passwd".into(), &SourceOptions::default()).await;
        assert_eq!(found.unwrap_err().code, "source_refused");
    }
}
