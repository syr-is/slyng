//! Opus for 48 kHz stereo, with a copy of the library that was translated to
//! Rust, so it builds for every system without a C compiler for it.

#[allow(clippy::unsafe_removed_from_name)]
use unsafe_libopus as lib;

pub const PACKET_MS: usize = 20;
/// One packet of 16 bit stereo at 48 kHz.
pub const PACKET_BYTES: usize = 48 * PACKET_MS * 2 * 2;
const RATE: i32 = 48_000;
/// 120 ms, the most that fits in a packet.
const MAX_SAMPLES: usize = 48 * 120;

pub struct Encoder(*mut lib::OpusEncoder);
// SAFETY: it is plain memory that only its owner uses.
unsafe impl Send for Encoder {}

impl Encoder {
    pub fn new(bitrate: i32) -> Option<Self> {
        let mut error = 0;
        // SAFETY: freed when this is dropped, and only used through `&mut self`.
        unsafe {
            let encoder =
                lib::opus_encoder_create(RATE, 2, lib::OPUS_APPLICATION_AUDIO, &mut error);
            if encoder.is_null() || error != 0 {
                return None;
            }
            lib::opus_encoder_ctl!(encoder, lib::OPUS_SET_BITRATE_REQUEST, bitrate);
            // Enough about each packet in the next one to fill in for a lost one.
            lib::opus_encoder_ctl!(encoder, lib::OPUS_SET_INBAND_FEC_REQUEST, 1);
            lib::opus_encoder_ctl!(encoder, lib::OPUS_SET_PACKET_LOSS_PERC_REQUEST, 5);
            Some(Self(encoder))
        }
    }

    /// One packet from `PACKET_MS` of samples.
    pub fn encode(&mut self, samples: &[i16]) -> Option<Vec<u8>> {
        let mut packet = vec![0; 1276];
        let count = (samples.len() / 2) as i32;
        // SAFETY: both lengths are those of the memory behind the pointers.
        let length = unsafe {
            lib::opus_encode(
                self.0,
                samples.as_ptr(),
                count,
                packet.as_mut_ptr(),
                packet.len() as i32,
            )
        };
        packet.truncate(usize::try_from(length).ok()?);
        Some(packet)
    }
}

impl Drop for Encoder {
    fn drop(&mut self) {
        // SAFETY: made in `new`, and nobody can use it anymore.
        unsafe { lib::opus_encoder_destroy(self.0) }
    }
}

/// Turns someone's Opus packets into samples. Each track needs its own.
pub struct Decoder(*mut lib::OpusDecoder);
// SAFETY: as above.
unsafe impl Send for Decoder {}
// SAFETY: a `&Decoder` can't do anything with it.
unsafe impl Sync for Decoder {}

impl Decoder {
    pub fn new() -> Option<Self> {
        let mut error = 0;
        // SAFETY: as above.
        let decoder = unsafe { lib::opus_decoder_create(RATE, 2, &mut error) };
        (!decoder.is_null() && error == 0).then_some(Self(decoder))
    }

    /// 16 bit samples, left and right in turn. None if the packet makes no sense.
    pub fn decode(&mut self, packet: &[u8]) -> Option<Vec<i16>> {
        let mut samples = vec![0; MAX_SAMPLES * 2];
        // SAFETY: both lengths are those of the memory behind the pointers.
        let count = unsafe {
            let (data, length) = (packet.as_ptr(), packet.len() as i32);
            lib::opus_decode(
                &mut *self.0,
                data,
                length,
                samples.as_mut_ptr(),
                MAX_SAMPLES as i32,
                0,
            )
        };
        samples.truncate(usize::try_from(count).ok()? * 2);
        Some(samples)
    }
}

impl Drop for Decoder {
    fn drop(&mut self) {
        // SAFETY: as above.
        unsafe { lib::opus_decoder_destroy(self.0) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gives_back_about_the_same_sound() {
        let (mut encoder, mut decoder) = (Encoder::new(128_000).unwrap(), Decoder::new().unwrap());
        let tone =
            |i: usize| (i as f32 * 440.0 * std::f32::consts::TAU / 48_000.0).sin() * 10_000.0;
        let mut loudest = 0;
        for packet in 0..50 {
            let samples: Vec<i16> = (0..1920)
                .map(|i| tone(packet * 960 + i / 2) as i16)
                .collect();
            let encoded = encoder.encode(&samples).unwrap();
            // 128 kbit/s, more or less.
            assert!((100..700).contains(&encoded.len()), "{}", encoded.len());
            let decoded = decoder.decode(&encoded).unwrap();
            assert_eq!(decoded.len(), 1920);
            loudest = decoded.into_iter().max().unwrap().max(loudest);
        }
        assert!((9_000..11_500).contains(&loudest), "{loudest}");
        assert_eq!(decoder.decode(&[0xff; 3]), None);
    }
}
