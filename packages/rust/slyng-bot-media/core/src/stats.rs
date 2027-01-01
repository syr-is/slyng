/// How the connection of a call is doing.
#[derive(Clone, Debug, Default)]
pub struct Stats {
    pub connected: bool,
    pub frames: u64,
    pub packets: u64,
    pub bytes: u64,
    /// Frames left out because this call fell behind.
    pub skipped: u64,
    /// The worst delay between when a frame was due and when it was sent.
    pub late_ms: u64,
    /// Packets that the system had no room for.
    pub dropped: u64,
    /// Lost packets that were sent once more.
    pub resent: u64,
    /// The part of our packets that got lost lately, before sending them again.
    pub loss: f32,
    pub rtt_ms: f32,
    /// What the connection can carry, by str0m's estimate, in bits per second.
    pub estimate: u64,
    /// `udp` or `tcp`.
    pub protocol: String,
}

impl Stats {
    pub fn to_json(&self) -> serde_json::Value {
        serde_json::json!({
            "connected": self.connected, "frames": self.frames, "packets": self.packets,
            "bytes": self.bytes, "skipped": self.skipped, "lateMs": self.late_ms,
            "dropped": self.dropped, "resent": self.resent, "loss": self.loss,
            "rttMs": self.rtt_ms, "estimate": self.estimate, "protocol": self.protocol,
        })
    }
}
