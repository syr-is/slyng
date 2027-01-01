//! Reads the frames out of a Matroska stream while ffmpeg writes it.
//!
//! One pipe carries everything with its times. Today's code opens a pipe for
//! each output, which Rust can't do on Windows without extra work.

use std::io;
use tokio::io::{AsyncRead, AsyncReadExt};

pub struct Block {
    /// Counted from 0, in the order ffmpeg has them.
    pub track: usize,
    /// Milliseconds.
    pub time: u64,
    pub data: Vec<u8>,
}

pub struct Reader<R> {
    input: R,
    cluster: u64,
}

const SEGMENT: u32 = 0x1853_8067;
const CLUSTER: u32 = 0x1f43_b675;
const GROUP: u32 = 0xa0;
const TIMESTAMP: u32 = 0xe7;
const SIMPLE_BLOCK: u32 = 0xa3;
const BLOCK: u32 = 0xa1;
const MAX_BLOCK: u64 = 16 << 20;

impl<R: AsyncRead + Unpin> Reader<R> {
    pub fn new(input: R) -> Self {
        Self { input, cluster: 0 }
    }

    async fn number(&mut self, keep_mark: bool) -> io::Result<u64> {
        let first = self.input.read_u8().await?;
        let more = first.leading_zeros();
        if more > 7 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "not Matroska"));
        }
        let mut value = u64::from(if keep_mark {
            first
        } else {
            first & (0x7f >> more)
        });
        for _ in 0..more {
            value = value << 8 | u64::from(self.input.read_u8().await?);
        }
        Ok(value)
    }

    /// The next frame, or an error at the end.
    pub async fn next(&mut self) -> io::Result<Block> {
        loop {
            let id = self.number(true).await? as u32;
            let size = self.number(false).await?;
            match id {
                // Look inside these.
                SEGMENT | CLUSTER | GROUP => continue,
                _ if size > MAX_BLOCK => {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidData,
                        "too big a piece",
                    ))
                }
                _ => {}
            }
            let mut data = vec![0; size as usize];
            self.input.read_exact(&mut data).await?;
            match id {
                TIMESTAMP => {
                    self.cluster = data.iter().fold(0, |sum, byte| sum << 8 | u64::from(*byte))
                }
                SIMPLE_BLOCK | BLOCK if data.len() > 4 => {
                    let offset = i64::from(i16::from_be_bytes([data[1], data[2]]));
                    return Ok(Block {
                        track: usize::from(data[0] & 0x7f) - 1,
                        time: self.cluster.saturating_add_signed(offset),
                        data: data.split_off(4),
                    });
                }
                _ => {}
            }
        }
    }
}
