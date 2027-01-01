//! Encoded frames, encrypting them and cutting them into packets.
//! The same as `frame-crypto.ts` and werift's packetizers do today.

use std::time::Instant;

use aws_lc_rs::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
use aws_lc_rs::{hkdf, rand};

const SALT: &[u8] = b"LKFrameEncryptionKey";
const START_CODE: &[u8] = &[0, 0, 0, 1];
/// Payload bytes per packet. Leaves room for RTP, SRTP, UDP and TURN around it.
const MAX_PAYLOAD: usize = 1150;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Codec {
    Opus,
    Vp8,
    Vp9,
    H264,
}

impl Codec {
    pub fn parse(name: &str) -> Option<Self> {
        Some(match name {
            "opus" => Self::Opus,
            "vp8" => Self::Vp8,
            "vp9" => Self::Vp9,
            "h264" => Self::H264,
            _ => return None,
        })
    }
    pub fn name(self) -> &'static str {
        match self {
            Self::Opus => "opus",
            Self::Vp8 => "vp8",
            Self::Vp9 => "vp9",
            Self::H264 => "h264",
        }
    }
    pub fn is_video(self) -> bool {
        self != Self::Opus
    }
    pub fn clock_khz(self) -> u64 {
        if self.is_video() {
            90
        } else {
            48
        }
    }
}

/// One frame as it came out of the encoder. Shared by all calls that show it.
#[derive(Debug)]
pub struct Frame {
    pub track: usize,
    pub codec: Codec,
    /// H.264 has a four byte start code in front of every unit.
    pub data: Vec<u8>,
    pub keyframe: bool,
    /// So much stays readable. Worked out once, not in every call.
    pub clear: usize,
    /// Milliseconds since the broadcast started.
    pub time: u64,
    /// When it is due.
    pub at: Instant,
}

impl Frame {
    pub fn new(track: usize, codec: Codec, data: Vec<u8>, time: u64, at: Instant) -> Option<Self> {
        let first = *data.first()?;
        let keyframe = match codec {
            Codec::Opus => true,
            Codec::Vp8 => first & 1 == 0,
            Codec::Vp9 => first & 0x0c == 0,
            Codec::H264 => units(&data).any(|(at, _)| data[at] & 0x1f == 5),
        };
        let clear = match codec {
            Codec::Opus => 1,
            Codec::Vp8 if keyframe => 10,
            Codec::Vp8 => 3,
            Codec::Vp9 => 0,
            // Up to the second byte of the first piece of the picture.
            Codec::H264 => {
                units(&data)
                    .find(|(at, _)| matches!(data[*at] & 0x1f, 1 | 5))?
                    .0
                    + 2
            }
        };
        Some(Self {
            track,
            codec,
            clear: clear.min(data.len()),
            data,
            keyframe,
            time,
            at,
        })
    }
}

/// Where each H.264 unit starts and ends, without its start code.
fn units(data: &[u8]) -> impl Iterator<Item = (usize, usize)> + '_ {
    let mut next = find_start(data, 0);
    std::iter::from_fn(move || loop {
        let (_, from) = next?;
        next = find_start(data, from);
        let to = next.map_or(data.len(), |(code, _)| code);
        if to > from {
            return Some((from, to));
        }
    })
}

/// The next start code: where it begins, and where the unit after it does.
fn find_start(data: &[u8], from: usize) -> Option<(usize, usize)> {
    let mut at = from;
    while at + 3 <= data.len() {
        match data[at + 2] {
            0 => at += 1,
            1 if data[at] == 0 && data[at + 1] == 0 => {
                let longer = at > from && data[at - 1] == 0;
                return Some((at - usize::from(longer), at + 3));
            }
            _ => at += 3,
        }
    }
    None
}

struct Len32;
impl hkdf::KeyType for Len32 {
    fn len(&self) -> usize {
        32
    }
}

fn frame_key(secret: &[u8]) -> LessSafeKey {
    let mut key = [0; 32];
    hkdf::Salt::new(hkdf::HKDF_SHA256, SALT)
        .extract(secret)
        .expand(&[&[0; 128]], Len32)
        .and_then(|okm| okm.fill(&mut key))
        .expect("32 bytes are within what HKDF gives");
    LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &key).expect("the key has 32 bytes"))
}

/// Encrypts what one call sends. Every call has a key of its own.
pub struct Sealer {
    key: LessSafeKey,
    index: u8,
    nonce: [u8; NONCE_LEN],
    sent: u64,
}

impl Sealer {
    pub fn new(secret: &[u8], index: u8) -> Self {
        let mut nonce = [0; NONCE_LEN];
        rand::fill(&mut nonce[..4]).expect("the system has random numbers");
        Self {
            key: frame_key(secret),
            index,
            nonce,
            sent: 0,
        }
    }

    /// clear bytes | ciphertext | tag (16) | nonce (12) | 12 | key index
    pub fn seal(&mut self, frame: &Frame, out: &mut Vec<u8>) {
        let clear = frame.clear;
        loop {
            out.clear();
            out.reserve(frame.data.len() + 32);
            out.extend_from_slice(&frame.data);
            self.nonce[4..].copy_from_slice(&self.sent.to_be_bytes());
            self.sent += 1;
            let (aad, body) = out.split_at_mut(clear);
            let nonce = Nonce::assume_unique_for_key(self.nonce);
            let tag = self
                .key
                .seal_in_place_separate_tag(nonce, Aad::from(&*aad), body)
                .expect("frames are far below the limit of AES-GCM");
            out.extend_from_slice(tag.as_ref());
            out.extend_from_slice(&self.nonce);
            out.extend_from_slice(&[NONCE_LEN as u8, self.index]);
            if frame.codec != Codec::H264 {
                return;
            }
            // Browsers read the number of the picture's settings from the first
            // encrypted byte and refuse a wrong one. With this bit it is 0.
            if !frame.keyframe || out[clear] & 0x80 != 0 {
                break;
            }
        }
        escape(out, clear);
    }
}

/// Nothing in an H.264 unit may look like the start of another.
fn escape(data: &mut Vec<u8>, from: usize) {
    let body = data.split_off(from);
    let mut zeros = 0;
    for byte in body {
        if zeros == 2 && byte <= 3 {
            data.push(3);
            zeros = 0;
        }
        data.push(byte);
        zeros = if byte == 0 { zeros + 1 } else { 0 };
    }
}

/// Opens someone's sound, to show that it works in this direction too.
pub struct Opener {
    key: LessSafeKey,
    index: u8,
}

impl Opener {
    pub fn new(secret: &[u8], index: u8) -> Self {
        Self {
            key: frame_key(secret),
            index,
        }
    }
    pub fn open(&self, clear: usize, sealed: &[u8]) -> Option<Vec<u8>> {
        let (rest, trailer) = sealed.split_at(sealed.len().checked_sub(NONCE_LEN + 2)?);
        if trailer[NONCE_LEN..] != [NONCE_LEN as u8, self.index] || rest.len() < clear {
            return None;
        }
        let nonce = Nonce::try_assume_unique_for_key(&trailer[..NONCE_LEN]).ok()?;
        let (head, body) = rest.split_at(clear);
        let mut body = body.to_vec();
        let opened = self
            .key
            .open_in_place(nonce, Aad::from(head), &mut body)
            .ok()?;
        Some([head, opened].concat())
    }
}

/// Cuts up an encrypted frame. str0m can do this too, but reads the frames for
/// it, and what it looks at in VP9 is encrypted here.
pub struct Packetizer {
    picture: u16,
}

impl Packetizer {
    pub fn new() -> Self {
        Self { picture: 0 }
    }

    /// Calls `send` with each payload, and whether it is the last.
    pub fn cut(&mut self, frame: &Frame, sealed: &[u8], mut send: impl FnMut(Vec<u8>, bool)) {
        match frame.codec {
            Codec::Opus => send(sealed.to_vec(), true),
            Codec::Vp8 | Codec::Vp9 => {
                self.picture = (self.picture + 1) & 0x7fff;
                let [high, low] = (self.picture | 0x8000).to_be_bytes();
                let count = sealed.len().div_ceil(MAX_PAYLOAD);
                for (i, piece) in sealed.chunks(MAX_PAYLOAD).enumerate() {
                    let (start, end) = (i == 0, i + 1 == count);
                    let mut packet = Vec::with_capacity(piece.len() + 4);
                    if frame.codec == Codec::Vp8 {
                        // Has more fields, starts a partition; has a picture number.
                        packet.extend([0x80 | u8::from(start) << 4, 0x80, high, low]);
                    } else {
                        let inter = u8::from(!frame.keyframe) << 6;
                        let edges = u8::from(start) << 3 | u8::from(end) << 2;
                        packet.extend([0x80 | inter | edges, high, low]);
                    }
                    packet.extend_from_slice(piece);
                    send(packet, end);
                }
            }
            Codec::H264 => {
                let units: Vec<_> = units(sealed).map(|(from, to)| &sealed[from..to]).collect();
                let settings = units
                    .iter()
                    .take_while(|u| matches!(u[0] & 0x1f, 7 | 8))
                    .count();
                let mut at = 0;
                if settings > 1 {
                    let mut packet = vec![0x78];
                    for unit in &units[..settings] {
                        packet.extend((unit.len() as u16).to_be_bytes());
                        packet.extend_from_slice(unit);
                    }
                    if packet.len() <= MAX_PAYLOAD {
                        at = settings;
                        send(packet, at == units.len());
                    }
                }
                for (i, unit) in units.iter().enumerate().skip(at) {
                    let last = i + 1 == units.len();
                    if unit.len() <= MAX_PAYLOAD {
                        send(unit.to_vec(), last);
                        continue;
                    }
                    let count = (unit.len() - 1).div_ceil(MAX_PAYLOAD - 2);
                    for (j, piece) in unit[1..].chunks(MAX_PAYLOAD - 2).enumerate() {
                        let (start, end) = (j == 0, j + 1 == count);
                        let edges = u8::from(start) << 7 | u8::from(end) << 6;
                        let mut packet = vec![unit[0] & 0xe0 | 28, edges | unit[0] & 0x1f];
                        packet.extend_from_slice(piece);
                        send(packet, last && end);
                    }
                }
            }
        }
    }
}

/// Units with a length in front, as Matroska has them, to ones with start codes.
pub fn with_start_codes(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len() + 16);
    let mut rest = data;
    while rest.len() > 4 {
        let length = u32::from_be_bytes([rest[0], rest[1], rest[2], rest[3]]) as usize;
        let Some(unit) = rest.get(4..4 + length).filter(|unit| !unit.is_empty()) else {
            break;
        };
        // Without marks between pictures and notes, as the TypeScript does it.
        if !matches!(unit[0] & 0x1f, 6 | 9) {
            out.extend_from_slice(START_CODE);
            out.extend_from_slice(unit);
        }
        rest = &rest[4 + length..];
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_what_it_sealed() {
        for (codec, clear) in [(Codec::Opus, 1), (Codec::Vp8, 10), (Codec::Vp9, 0)] {
            let data: Vec<u8> = (0..200).collect();
            let frame = Frame::new(0, codec, data.clone(), 0, Instant::now()).unwrap();
            let mut sealed = Vec::new();
            Sealer::new(&[7; 32], 3).seal(&frame, &mut sealed);
            assert_eq!(frame.clear, clear);
            assert_eq!(Opener::new(&[7; 32], 3).open(clear, &sealed), Some(data));
            assert_eq!(Opener::new(&[8; 32], 3).open(clear, &sealed), None);
        }
    }

    #[test]
    fn h264_stays_in_units() {
        let mut picture = [
            vec![
                0, 0, 0, 1, 0x67, 1, 2, 0, 0, 0, 1, 0x68, 3, 0, 0, 0, 1, 0x65,
            ],
            vec![0; 3000],
        ]
        .concat();
        picture.push(9);
        let frame = Frame::new(0, Codec::H264, picture, 0, Instant::now()).unwrap();
        assert!(frame.keyframe);
        assert_eq!(frame.clear, 19);
        for _ in 0..200 {
            let mut sealed = Vec::new();
            Sealer::new(&[7; 32], 0).seal(&frame, &mut sealed);
            assert_eq!(units(&sealed).count(), 3);
            let mut packets = Vec::new();
            Packetizer::new().cut(&frame, &sealed, |packet, last| packets.push((packet, last)));
            assert_eq!(packets[0].0[0], 0x78);
            assert_eq!(packets.iter().filter(|(_, last)| *last).count(), 1);
        }
    }
}
