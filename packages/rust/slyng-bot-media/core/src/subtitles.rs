//! Reads subtitles as ffmpeg writes them, and knows which are on.

use std::sync::LazyLock;

use regex_lite::Regex;
use tokio::io::{AsyncRead, AsyncReadExt};

use crate::error::PlayerError;
use crate::ffmpeg::{run_once, AS_TEXT, QUIET};
use crate::source::{open_input, PlaySource, SourceOptions};

/// So much text viewers take at once.
const MAX_TEXT: usize = 500;

#[derive(Clone, Debug, PartialEq)]
pub struct Cue {
    /// In milliseconds.
    pub start: f64,
    pub end: f64,
    pub text: String,
}

/// One entry of an `.srt` file. ffmpeg gives each part of a time its own sign.
fn parse_cue(entry: &str) -> Option<Cue> {
    static CUE: LazyLock<Regex> = LazyLock::new(|| {
        let time = r"(-?\d+):(-?\d+):(-?\d+),(-?\d+)";
        Regex::new(&format!(r"(?s)^\d+\n{time} --> {time}\n(.*)$")).unwrap()
    });
    let found = CUE.captures(entry.trim())?;
    let number = |i| found.get(i)?.as_str().parse::<f64>().ok();
    let at = |i| {
        Some(
            ((number(i)? * 60.0 + number(i + 1)?) * 60.0 + number(i + 2)?) * 1000.0
                + number(i + 3)?,
        )
    };
    let text = found.get(9)?.as_str().trim();
    (!text.is_empty()).then_some(Cue {
        start: at(1)?,
        end: at(5)?,
        text: text.into(),
    })
}

/// Cuts whole entries off the front. They start with a number and a time, so an
/// empty line in a text doesn't end one.
fn take_entries(held: &mut String) -> Vec<Cue> {
    static NEXT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d+\n-?\d+:-?\d+:").unwrap());
    let mut cues = Vec::new();
    let (mut from, mut searched) = (0, 0);
    while let Some(at) = held[searched..].find("\n\n") {
        let (end, next) = (searched + at, searched + at + 2);
        searched = end + 1;
        if next == held.len() || NEXT.is_match(&held[next..]) {
            cues.extend(parse_cue(&held[from..end]));
            (from, searched) = (next, next);
        }
    }
    held.drain(..from);
    cues
}

pub struct Cues<R> {
    from: R,
    bytes: Vec<u8>,
    held: String,
}

impl<R: AsyncRead + Unpin> Cues<R> {
    pub fn new(from: R) -> Self {
        Self {
            from,
            bytes: Vec::new(),
            held: String::new(),
        }
    }

    /// Those that came next, or None at the end.
    pub async fn next(&mut self) -> Option<Vec<Cue>> {
        if self.from.read_buf(&mut self.bytes).await.unwrap_or(0) == 0 {
            let last = parse_cue(&std::mem::take(&mut self.held))?;
            return Some(vec![last]);
        }
        // A letter may have come in two parts.
        let whole = match std::str::from_utf8(&self.bytes) {
            Ok(_) => self.bytes.len(),
            Err(error) if error.error_len().is_none() => error.valid_up_to(),
            Err(_) => self.bytes.len(),
        };
        let bytes: Vec<u8> = self.bytes.drain(..whole).collect();
        self.held.push_str(&String::from_utf8_lossy(&bytes));
        Some(take_entries(&mut self.held))
    }
}

/// What to show at a moment, with the ones that started first on top.
pub fn text_at(cues: &[Cue], position: f64) -> String {
    let on = cues
        .iter()
        .filter(|cue| cue.start <= position && position < cue.end);
    let text = on.map(|cue| &cue.text[..]).collect::<Vec<_>>().join("\n");
    // Viewers count the way JavaScript does.
    let mut length = 0;
    let fits = |letter: &char| {
        length += letter.len_utf16();
        length <= MAX_TEXT
    };
    text.chars().take_while(fits).collect()
}

/// All of a file that has nothing but subtitles, by the same rules as anything we play.
pub async fn load(source: String, options: &SourceOptions) -> Result<Vec<Cue>, PlayerError> {
    let input = open_input(PlaySource::Address(source), options).await?;
    let mut args: Vec<String> = QUIET.map(String::from).into();
    args.extend(input.args(0.0, false));
    args.extend(
        ["-map", "0:s:0"]
            .into_iter()
            .chain(AS_TEXT)
            .chain(["pipe:1"])
            .map(String::from),
    );
    let ffmpeg = options.ffmpeg.as_deref().unwrap_or("ffmpeg");
    let (mut out, problem) = run_once(ffmpeg, &args, &input.env).await?;
    if let Some(problem) = problem {
        let message = format!("These subtitles can't be read: {problem}");
        return Err(PlayerError::new("source_failed", message));
    }
    let mut cues = take_entries(&mut out);
    cues.extend(parse_cue(&out));
    Ok(cues)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn reads_entries_whatever_pieces_they_come_in() {
        let srt = "1\n00:00:01,000 --> 00:00:02,500\nHé\nthere\n\n2\n-00:00:-1,-500 --> 01:00:00,000\n2001\n\n3\n00:00:00,000 --> 00:00:00,000\n\n\n";
        for size in 1..srt.len() {
            let mut cues_in = pieces_of(srt.as_bytes(), size);
            let mut cues = Vec::new();
            while let Some(more) = cues_in.next().await {
                cues.extend(more);
            }
            assert_eq!(cues.len(), 2, "{size}");
            assert_eq!((cues[0].start, cues[0].end), (1000.0, 2500.0));
            assert_eq!(cues[0].text, "Hé\nthere");
            assert_eq!((cues[1].start, cues[1].end), (-1500.0, 3_600_000.0));
        }
    }

    #[test]
    fn an_empty_line_does_not_end_a_text() {
        let mut held = "1\n00:00:01,000 --> 00:00:02,500\nOne\n\nTwo\n\n2\n00:".to_string();
        assert_eq!(take_entries(&mut held), []);
        held.push_str("00:03,000 --> 00:00:04,000\nThree\n\n");
        let texts: Vec<_> = take_entries(&mut held)
            .into_iter()
            .map(|cue| cue.text)
            .collect();
        assert_eq!(texts, ["One\n\nTwo", "Three"]);
        assert!(held.is_empty());
    }

    /// Hands out no more than so many bytes at once.
    struct Pieces<'a>(&'a [u8], usize);

    impl AsyncRead for Pieces<'_> {
        fn poll_read(
            mut self: std::pin::Pin<&mut Self>,
            _: &mut std::task::Context,
            buffer: &mut tokio::io::ReadBuf,
        ) -> std::task::Poll<std::io::Result<()>> {
            let size = self.1.min(self.0.len()).min(buffer.remaining());
            let (now, later) = self.0.split_at(size);
            buffer.put_slice(now);
            self.0 = later;
            std::task::Poll::Ready(Ok(()))
        }
    }

    fn pieces_of(text: &[u8], size: usize) -> Cues<Pieces<'_>> {
        Cues::new(Pieces(text, size))
    }

    #[test]
    fn shows_what_is_on() {
        let cue = |start, end, text: &str| Cue {
            start,
            end,
            text: text.into(),
        };
        let cues = [cue(0.0, 10.0, "a"), cue(5.0, 15.0, "b")];
        assert_eq!(text_at(&cues, 7.0), "a\nb");
        assert_eq!(text_at(&cues, 10.0), "b");
        assert_eq!(text_at(&cues, 15.0), "");
        assert_eq!(
            text_at(&[cue(0.0, 1.0, &"😀".repeat(400))], 0.0)
                .chars()
                .count(),
            250
        );
    }
}
