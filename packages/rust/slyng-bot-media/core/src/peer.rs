//! One WebRTC connection with its sockets. str0m does the protocol, and has no
//! sockets, clocks or threads of its own.

use std::collections::{HashMap, VecDeque};
use std::io;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::time::{Duration, Instant};

use str0m::bwe::Bitrate;
use str0m::format::Codec as Format;
use str0m::net::{Protocol, Receive, TcpType};
use str0m::rtp::rtcp::Rtcp;
use str0m::rtp::{RawPacket, Ssrc};
use str0m::{Candidate, Event, Input, Output, Rtc};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpStream, UdpSocket};
use tokio::sync::mpsc;

const START_BITRATE: u64 = 3_000_000;
/// Packets waiting for a TCP connection. More are dropped, as UDP would.
const TCP_QUEUE: usize = 512;

/// Packets kept of each track: seconds of it, even of a picture in high quality.
const KEPT: usize = 2048;
/// Nobody can have missed one for a second time sooner than this.
const AGAIN_AFTER: Duration = Duration::from_millis(20);

/// Packets just as they were sent, to send them again when one got lost.
///
/// str0m only does that on a track of its own (RTX). LiveKit has none of those
/// for sound, and with many losses it repairs pictures less well that way.
/// Writing a packet once more would encrypt it twice with the same nonce, so
/// the very same bytes go out.
#[derive(Default)]
struct Kept {
    tracks: HashMap<u32, VecDeque<Sent>>,
}

struct Sent {
    sequence: u16,
    packet: Vec<u8>,
    again: Option<Instant>,
}

impl Kept {
    fn keep(&mut self, packet: &[u8]) {
        let Some((sequence, ssrc)) = rtp_of(packet) else {
            return;
        };
        let Some(kept) = self.tracks.get_mut(&ssrc) else {
            return;
        };
        // The oldest one's memory is used again.
        let mut bytes = if kept.len() == KEPT {
            kept.pop_front().map(|sent| sent.packet).unwrap_or_default()
        } else {
            Vec::new()
        };
        bytes.clear();
        bytes.extend_from_slice(packet);
        kept.push_back(Sent {
            sequence,
            packet: bytes,
            again: None,
        });
    }

    /// None if it is too old, or was only just sent again.
    fn take(&mut self, ssrc: u32, sequence: u16, now: Instant) -> Option<Vec<u8>> {
        let kept = self.tracks.get_mut(&ssrc)?;
        // They are in order, so its place is known.
        let back = kept.back()?.sequence.wrapping_sub(sequence);
        let at = kept.len().checked_sub(1 + usize::from(back))?;
        let sent = kept.get_mut(at).filter(|sent| sent.sequence == sequence)?;
        if sent.again.is_some_and(|at| now - at < AGAIN_AFTER) {
            return None;
        }
        sent.again = Some(now);
        Some(sent.packet.clone())
    }
}

/// The sequence number and the track, which aren't encrypted. None for RTCP
/// and everything else that isn't media.
fn rtp_of(packet: &[u8]) -> Option<(u16, u32)> {
    if packet.len() < 12 || packet[0] >> 6 != 2 || (192..=223).contains(&packet[1]) {
        return None;
    }
    let sequence = u16::from_be_bytes([packet[2], packet[3]]);
    let ssrc = u32::from_be_bytes([packet[8], packet[9], packet[10], packet[11]]);
    Some((sequence, ssrc))
}

struct Tcp {
    local: SocketAddr,
    remote: SocketAddr,
    out: mpsc::Sender<Vec<u8>>,
}

pub struct Peer {
    pub rtc: Rtc,
    udp: UdpSocket,
    local: SocketAddr,
    only_tcp: bool,
    tcp: Vec<Tcp>,
    arrived: mpsc::Receiver<(SocketAddr, SocketAddr, Vec<u8>)>,
    arrive: mpsc::Sender<(SocketAddr, SocketAddr, Vec<u8>)>,
    pub wake: Instant,
    kept: Kept,
    /// Where the last packet went, for sending one again.
    way: Option<(Protocol, SocketAddr, SocketAddr)>,
    /// Packets sent once more.
    pub resent: u64,
    /// Could not be sent, as the system's buffers were full.
    pub dropped: u64,
    buffer: Box<[u8; 2048]>,
}

/// The address this computer would use to get to the server.
async fn own_address(server: &str) -> io::Result<IpAddr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).await?;
    socket.connect(server).await?;
    Ok(socket.local_addr()?.ip())
}

impl Peer {
    pub async fn new(server: &str, only_tcp: bool, sends: bool) -> io::Result<Self> {
        let ip = own_address(server).await?;
        let udp = UdpSocket::bind((ip, 0)).await?;
        let local = udp.local_addr()?;
        let mut config = Rtc::builder()
            .clear_codecs()
            .enable_opus(true, false)
            .enable_vp8(true)
            .set_rtp_mode(true)
            // A keyframe alone can fill the default.
            .set_send_buffer_video(2048)
            .set_stats_interval(Some(Duration::from_secs(1)));
        if sends {
            config = config
                .enable_vp9(true)
                .enable_h264(true)
                .enable_bwe(Some(Bitrate::bps(START_BITRATE)))
                // Tells which packets got lost.
                .enable_raw_packets(true);
        }
        let mut rtc = config.build(Instant::now());
        if !only_tcp {
            rtc.add_local_candidate(Candidate::host(local, "udp").map_err(io::Error::other)?);
        }
        let (arrive, arrived) = mpsc::channel(TCP_QUEUE);
        Ok(Self {
            rtc,
            udp,
            local,
            only_tcp,
            tcp: Vec::new(),
            arrived,
            arrive,
            wake: Instant::now(),
            kept: Kept::default(),
            way: None,
            resent: 0,
            dropped: 0,
            buffer: Box::new([0; 2048]),
        })
    }

    /// An address of the server. TCP ones get a connection right away.
    pub async fn add_remote(&mut self, candidate: &str) {
        let Ok(candidate) = Candidate::from_sdp_string(candidate) else {
            return;
        };
        if candidate.proto() == Protocol::Tcp {
            // Only where UDP doesn't get through; the full version tries both.
            if !self.only_tcp || !candidate.addr().is_ipv4() {
                return;
            }
            let _ = self.connect_tcp(candidate.addr()).await;
        } else if self.only_tcp {
            return;
        }
        self.rtc.add_remote_candidate(candidate);
        // str0m has no clock: without this it waits for a packet before it sends
        // its first check, and behind a NAT none ever comes.
        let _ = self.tick();
    }

    async fn connect_tcp(&mut self, remote: SocketAddr) -> io::Result<()> {
        let stream = TcpStream::connect(remote).await?;
        stream.set_nodelay(true)?;
        let local = stream.local_addr()?;
        let candidate = Candidate::builder()
            .tcp()
            .host(local)
            .tcptype(TcpType::Active)
            .build();
        self.rtc
            .add_local_candidate(candidate.map_err(io::Error::other)?);
        let (mut reader, mut writer) = stream.into_split();
        let (out, mut outgoing) = mpsc::channel::<Vec<u8>>(TCP_QUEUE);
        let arrive = self.arrive.clone();
        // Each packet has its length in front (RFC 4571).
        tokio::spawn(async move {
            while let Ok(length) = reader.read_u16().await {
                let mut data = vec![0; length.into()];
                if reader.read_exact(&mut data).await.is_err() {
                    break;
                }
                if arrive.send((remote, local, data)).await.is_err() {
                    break;
                }
            }
        });
        tokio::spawn(async move {
            while let Some(data) = outgoing.recv().await {
                if writer.write_all(&data).await.is_err() {
                    break;
                }
            }
        });
        self.tcp.push(Tcp { local, remote, out });
        Ok(())
    }

    /// Waits for packets and hands over all that are there.
    pub async fn receive(&mut self) -> Result<(), str0m::RtcError> {
        tokio::select! {
            _ = self.udp.readable() => {
                for _ in 0..64 {
                    let Ok((length, from)) = self.udp.try_recv_from(&mut self.buffer[..]) else { break };
                    let Ok(contents) = self.buffer[..length].try_into() else { continue };
                    let received = Receive { proto: Protocol::Udp, source: from, destination: self.local, contents };
                    self.rtc.handle_input(Input::Receive(Instant::now(), received))?;
                    // Nothing else may go in before this came out, so the caller drains.
                    return Ok(());
                }
            }
            Some((source, destination, data)) = self.arrived.recv() => {
                if let Ok(contents) = data[..].try_into() {
                    let received = Receive { proto: Protocol::Tcp, source, destination, contents };
                    self.rtc.handle_input(Input::Receive(Instant::now(), received))?;
                }
            }
        }
        Ok(())
    }

    pub fn tick(&mut self) -> Result<(), str0m::RtcError> {
        self.rtc.handle_input(Input::Timeout(Instant::now()))
    }

    /// Sends what str0m wants sent, up to its next event.
    pub fn poll(&mut self) -> Result<Option<Event>, str0m::RtcError> {
        loop {
            match self.rtc.poll_output()? {
                Output::Timeout(at) => {
                    self.wake = at;
                    return Ok(None);
                }
                Output::Event(Event::RawPacket(packet)) => {
                    if let RawPacket::RtcpRx(Rtcp::Nack(nack)) = *packet {
                        self.send_again(&nack);
                    }
                }
                Output::Event(event) => return Ok(Some(event)),
                Output::Transmit(packet) => {
                    self.kept.keep(&packet.contents);
                    let way = (packet.proto, packet.source, packet.destination);
                    if rtp_of(&packet.contents).is_some() {
                        self.way = Some(way);
                    }
                    self.transmit(way, &packet.contents);
                }
            }
        }
    }

    fn transmit(
        &mut self,
        (proto, source, destination): (Protocol, SocketAddr, SocketAddr),
        packet: &[u8],
    ) {
        let sent = if proto == Protocol::Udp {
            self.udp.try_send_to(packet, destination).is_ok()
        } else {
            let way = self
                .tcp
                .iter()
                .find(|tcp| tcp.local == source && tcp.remote == destination);
            let length = (packet.len() as u16).to_be_bytes();
            way.is_some_and(|tcp| tcp.out.try_send([&length[..], packet].concat()).is_ok())
        };
        self.dropped += u64::from(!sent);
    }

    /// Lost packets of this track are sent again from here on.
    pub fn keep(&mut self, ssrc: Ssrc) {
        self.kept.tracks.entry(*ssrc).or_default();
    }

    fn send_again(&mut self, nack: &str0m::rtp::rtcp::Nack) {
        let Some(way) = self.way else { return };
        let (ssrc, now) = (*nack.ssrc, Instant::now());
        for entry in nack.reports.iter() {
            let missing = (0..16)
                .filter(|bit| entry.blp >> bit & 1 == 1)
                .map(|bit| bit + 1);
            for after in std::iter::once(0).chain(missing) {
                let sequence = entry.pid.wrapping_add(after);
                let Some(packet) = self.kept.take(ssrc, sequence, now) else {
                    continue;
                };
                self.transmit(way, &packet);
                self.resent += 1;
            }
        }
    }

    /// What str0m calls this format on this track.
    pub fn payload_type(&self, mid: str0m::media::Mid, format: Format) -> Option<str0m::media::Pt> {
        let allowed = self.rtc.media(mid)?.remote_pts();
        let all = self.rtc.codec_config().params();
        all.iter()
            .filter(|params| params.spec().codec == format)
            .map(|params| params.pt())
            .find(|pt| allowed.contains(pt))
    }
}
