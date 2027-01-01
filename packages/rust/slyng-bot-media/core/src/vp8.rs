//! Puts the packets of a VP8 stream back together into frames.

use std::collections::HashMap;

/// Give up on a missing packet after this many newer ones.
const PATIENCE: usize = 512;

struct Part {
    payload: Vec<u8>,
    is_start: bool,
    is_last: bool,
    time: u32,
}

/// Without what is only there for the way, which has a length that varies.
fn take_apart(packet: &[u8]) -> Option<(bool, &[u8])> {
    let first = *packet.first()?;
    let mut length = 1;
    if first & 0x80 != 0 {
        let more = *packet.get(1)?;
        length = 2;
        if more & 0x80 != 0 {
            length += if packet.get(2)? & 0x80 != 0 { 2 } else { 1 };
        }
        length += usize::from(more & 0x40 != 0);
        length += usize::from(more & 0x30 != 0);
    }
    Some((
        first & 0x10 != 0 && first & 0x0f == 0,
        packet.get(length..)?,
    ))
}

#[derive(Default)]
pub struct Assembler {
    parts: HashMap<u16, Part>,
    /// The packet the next frame starts with. None until a keyframe.
    next: Option<u16>,
}

pub struct Assembled {
    pub data: Vec<u8>,
    /// At 90 kHz.
    pub time: u32,
}

impl Assembler {
    /// The frames that are whole now. `is_lost` if only a keyframe can get
    /// things going.
    pub fn push(
        &mut self,
        sequence: u16,
        time: u32,
        is_last: bool,
        packet: &[u8],
    ) -> (Vec<Assembled>, bool) {
        let Some((is_start, payload)) = take_apart(packet) else {
            return (Vec::new(), false);
        };
        let next = match self.next {
            Some(next) => next,
            None if is_start && payload.first().is_some_and(|byte| byte & 1 == 0) => sequence,
            None => return (Vec::new(), true),
        };
        self.next = Some(next);
        // Older than what we wait for, in numbers that start again after 65535.
        if sequence.wrapping_sub(next) >= 0x8000 {
            return (Vec::new(), false);
        }
        let part = Part {
            payload: payload.to_vec(),
            is_start,
            is_last,
            time,
        };
        self.parts.insert(sequence, part);
        let frames: Vec<_> = std::iter::from_fn(|| self.take()).collect();
        if frames.is_empty() && self.parts.len() > PATIENCE {
            self.parts.clear();
            self.next = None;
            return (frames, true);
        }
        (frames, false)
    }

    fn take(&mut self) -> Option<Assembled> {
        let first = self.next?;
        let mut last = first;
        while !self.parts.get(&last)?.is_last {
            last = last.wrapping_add(1);
        }
        let mut data = Vec::new();
        let mut time = 0;
        let mut at = first;
        loop {
            let part = self.parts.remove(&at)?;
            debug_assert!(part.is_start || at != first || part.payload.is_empty());
            data.extend(part.payload);
            time = part.time.max(time);
            if at == last {
                break;
            }
            at = at.wrapping_add(1);
        }
        self.next = Some(last.wrapping_add(1));
        Some(Assembled { data, time })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn puts_packets_in_order() {
        let mut frames = Assembler::default();
        let mut push = |sequence, last, packet: &[u8]| {
            let (frames, is_lost) = frames.push(sequence, 9, last, packet);
            let frames: Vec<_> = frames.into_iter().map(|frame| frame.data).collect();
            (frames, is_lost)
        };
        // Nothing without a keyframe.
        assert_eq!(push(65533, true, &[0x10, 1]), (vec![], true));
        assert_eq!(
            push(65534, false, &[0x90, 0x80, 0x81, 2, 0, 1]),
            (vec![], false)
        );
        assert_eq!(push(0, true, &[0x10, 7]), (vec![], false));
        let both = vec![vec![0, 1, 2], vec![7]];
        assert_eq!(push(65535, true, &[0, 2]), (both, false));
        // Too late.
        assert_eq!(push(65535, true, &[0, 2]), (vec![], false));
        for sequence in 2..=513 {
            assert_eq!(push(sequence, true, &[0x10, 1]), (vec![], false));
        }
        assert_eq!(push(514, true, &[0x10, 1]), (vec![], true));
    }
}
