//! One WebRTC connection with its sockets. str0m does the protocol, and has no
//! sockets, clocks or threads of its own.

use std::collections::{HashMap, VecDeque};
use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::task::Poll;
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

use crate::relay;

const START_BITRATE: u64 = 3_000_000;
/// Packets waiting for a connection that isn't UDP. More are dropped, as UDP would.
pub const QUEUE: usize = 1024;
/// Before trying slower ways than UDP.
const FALLBACK_AFTER: Duration = Duration::from_millis(1500);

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

/// Somewhere packets can go besides our own UDP sockets.
pub struct Way {
    proto: Protocol,
    /// What the server sees: our end of a TCP connection, or an address at a TURN server.
    source: SocketAddr,
    /// The only address this goes to. None for TURN, which goes anywhere.
    only: Option<SocketAddr>,
    candidate: Result<Candidate, str0m::error::IceError>,
    out: mpsc::Sender<(SocketAddr, Vec<u8>)>,
}

impl Way {
    pub fn relay(
        address: SocketAddr,
        local: SocketAddr,
        out: mpsc::Sender<(SocketAddr, Vec<u8>)>,
    ) -> Self {
        Self {
            proto: Protocol::Udp,
            source: address,
            only: None,
            candidate: Candidate::relayed(address, local, "udp"),
            out,
        }
    }
}

/// From the tasks that look after TCP connections.
pub enum Arrived {
    Way(Way),
    Packet {
        proto: Protocol,
        source: SocketAddr,
        destination: SocketAddr,
        data: Vec<u8>,
    },
}

impl Arrived {
    pub fn packet(
        proto: Protocol,
        source: SocketAddr,
        destination: SocketAddr,
        data: Vec<u8>,
    ) -> Self {
        Self::Packet {
            proto,
            source,
            destination,
            data,
        }
    }
}

/// How packets may travel. All of them, except in tests.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Travel {
    #[default]
    Any,
    OnlyTcp,
    OnlyRelay,
}

pub struct Peer {
    pub rtc: Rtc,
    udp: Vec<(UdpSocket, SocketAddr)>,
    ways: Vec<Way>,
    arrived: mpsc::Receiver<Arrived>,
    arrive: mpsc::Sender<Arrived>,
    travel: Travel,
    /// Candidates of the server that came before its description.
    early: Option<Vec<String>>,
    /// Slower ways, tried only if UDP hasn't worked by then.
    fallback_at: Option<Instant>,
    tcp: Vec<(Candidate, SocketAddr)>,
    relays: Vec<relay::Server>,
    /// When str0m wants to be woken.
    timeout: Instant,
    pub connected: bool,
    /// When something last came from the server.
    pub heard: Instant,
    kept: Kept,
    /// Where the last packet went, for sending one again.
    way: Option<(Protocol, SocketAddr, SocketAddr)>,
    /// Packets sent once more.
    pub resent: u64,
    /// Packets that the system had no room for.
    pub dropped: u64,
    buffer: Box<[u8; 2048]>,
}

/// The address this computer would use to get there. Nothing is sent.
fn own_address(there: &str) -> Option<IpAddr> {
    let any: IpAddr = match there.parse::<SocketAddr>().ok()? {
        SocketAddr::V4(_) => Ipv4Addr::UNSPECIFIED.into(),
        SocketAddr::V6(_) => Ipv6Addr::UNSPECIFIED.into(),
    };
    let socket = std::net::UdpSocket::bind((any, 0)).ok()?;
    socket.connect(there).ok()?;
    let ip = socket.local_addr().ok()?.ip();
    (!ip.is_unspecified()).then_some(ip)
}

/// One for each kind of address this computer has, and for itself if the
/// server is on it too.
fn sockets(is_local: bool) -> Vec<(UdpSocket, SocketAddr)> {
    // Addresses for examples: only the way there matters.
    let ways = ["192.0.2.1:9", "[2001:db8::1]:9"];
    let mut ips: Vec<IpAddr> = ways.into_iter().filter_map(own_address).collect();
    if is_local {
        ips.push(Ipv4Addr::LOCALHOST.into());
        ips.push(Ipv6Addr::LOCALHOST.into());
    }
    let bind = |ip| {
        let socket = std::net::UdpSocket::bind((ip, 0)).ok()?;
        socket.set_nonblocking(true).ok()?;
        let local = socket.local_addr().ok()?;
        Some((UdpSocket::from_std(socket).ok()?, local))
    };
    ips.into_iter().filter_map(bind).collect()
}

impl Peer {
    /// `is_local` if the server is on this computer. Has to run within tokio.
    pub fn new(is_local: bool, sends: bool, relays: Vec<relay::Server>, travel: Travel) -> Self {
        let mut config = Rtc::builder()
            .clear_codecs()
            .enable_opus(true, false)
            .enable_vp8(true)
            .set_rtp_mode(true)
            // A keyframe alone can fill the default.
            .set_send_buffer_video(2048)
            .set_stats_interval(sends.then_some(Duration::from_secs(1)));
        // So that silence means something.
        config.set_max_stun_rto(Duration::from_secs(2));
        if sends {
            config = config
                .enable_vp9(true)
                .enable_h264(true)
                .enable_bwe(Some(Bitrate::bps(START_BITRATE)))
                // Tells which packets got lost.
                .enable_raw_packets(true);
        }
        let now = Instant::now();
        let mut rtc = config.build(now);
        let udp = if travel == Travel::Any {
            sockets(is_local)
        } else {
            Vec::new()
        };
        for (_, local) in &udp {
            if let Ok(candidate) = Candidate::host(*local, "udp") {
                rtc.add_local_candidate(candidate);
            }
        }
        let (arrive, arrived) = mpsc::channel(QUEUE);
        Self {
            rtc,
            udp,
            ways: Vec::new(),
            arrived,
            arrive,
            travel,
            early: Some(Vec::new()),
            fallback_at: None,
            tcp: Vec::new(),
            relays,
            timeout: now,
            connected: false,
            heard: now,
            kept: Kept::default(),
            way: None,
            resent: 0,
            dropped: 0,
            buffer: Box::new([0; 2048]),
        }
    }

    /// The server's description is in, so its candidates mean something.
    pub fn described(&mut self) {
        for candidate in self.early.take().into_iter().flatten() {
            self.add_remote(candidate);
        }
    }

    /// An address of the server.
    pub fn add_remote(&mut self, text: String) {
        if let Some(early) = &mut self.early {
            return early.push(text);
        }
        let Ok(candidate) = Candidate::from_sdp_string(&text) else {
            return;
        };
        if self.fallback_at.is_none() && !self.connected {
            let wait = match self.travel {
                Travel::Any => FALLBACK_AFTER,
                _ => Duration::ZERO,
            };
            self.fallback_at = Some(Instant::now() + wait);
        }
        if candidate.proto() == Protocol::Tcp {
            let address = candidate.addr();
            self.tcp.push((candidate, address));
        } else {
            self.rtc.add_remote_candidate(candidate);
        }
        // str0m has no clock: without this it waits for a packet before it sends
        // its first check, and behind a NAT none ever comes.
        self.timeout = Instant::now();
    }

    fn fall_back(&mut self) {
        if self.travel != Travel::OnlyTcp {
            for server in self.relays.drain(..) {
                tokio::spawn(server.run(self.arrive.clone()));
            }
        }
        for (candidate, address) in std::mem::take(&mut self.tcp) {
            if self.travel == Travel::OnlyRelay {
                continue;
            }
            self.rtc.add_remote_candidate(candidate);
            tokio::spawn(connect_tcp(address, self.arrive.clone()));
        }
    }

    /// When to call `tick`.
    pub fn wake(&self) -> Instant {
        self.fallback_at
            .map_or(self.timeout, |at| at.min(self.timeout))
    }

    /// Waits for a packet, without doing anything with it yet, so that it can be
    /// given up on.
    pub async fn arrival(&mut self) -> Option<Arrived> {
        let udp = &self.udp;
        tokio::select! {
            () = std::future::poll_fn(|cx| {
                let is_ready = udp.iter().any(|(socket, _)| socket.poll_recv_ready(cx).is_ready());
                if is_ready { Poll::Ready(()) } else { Poll::Pending }
            }) => None,
            Some(arrived) = self.arrived.recv() => Some(arrived),
        }
    }

    /// Takes in what `arrival` found. Nothing else may go in before `poll` came
    /// to its end.
    pub fn receive(&mut self, arrived: Option<Arrived>) -> Result<(), str0m::RtcError> {
        let now = Instant::now();
        match arrived {
            None => {
                for (socket, local) in &self.udp {
                    let Ok((length, from)) = socket.try_recv_from(&mut self.buffer[..]) else {
                        continue;
                    };
                    let Ok(contents) = self.buffer[..length].try_into() else {
                        continue;
                    };
                    self.heard = now;
                    let received = Receive {
                        proto: Protocol::Udp,
                        source: from,
                        destination: *local,
                        contents,
                    };
                    return self.rtc.handle_input(Input::Receive(now, received));
                }
            }
            Some(Arrived::Packet {
                proto,
                source,
                destination,
                data,
            }) => {
                if let Ok(contents) = data[..].try_into() {
                    self.heard = now;
                    let received = Receive {
                        proto,
                        source,
                        destination,
                        contents,
                    };
                    return self.rtc.handle_input(Input::Receive(now, received));
                }
            }
            Some(Arrived::Way(mut way)) => {
                let bad = Err(str0m::error::IceError::BadCandidate(String::new()));
                if let Ok(candidate) = std::mem::replace(&mut way.candidate, bad) {
                    self.rtc.add_local_candidate(candidate);
                    self.ways.push(way);
                    self.timeout = now;
                }
            }
        }
        Ok(())
    }

    /// Does what is due by now.
    pub fn tick(&mut self) -> Result<(), str0m::RtcError> {
        let now = Instant::now();
        if self.fallback_at.is_some_and(|at| at <= now) {
            self.fallback_at = None;
            if !self.connected {
                self.fall_back();
            }
        }
        self.rtc.handle_input(Input::Timeout(now))
    }

    /// Sends what str0m wants sent, up to its next event.
    pub fn poll(&mut self) -> Result<Option<Event>, str0m::RtcError> {
        loop {
            match self.rtc.poll_output()? {
                Output::Timeout(at) => {
                    self.timeout = at;
                    return Ok(None);
                }
                Output::Event(Event::RawPacket(packet)) => {
                    if let RawPacket::RtcpRx(Rtcp::Nack(nack)) = *packet {
                        self.send_again(&nack);
                    }
                }
                Output::Event(Event::Connected) => self.connected = true,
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
        let own = self.udp.iter().find(|(_, local)| *local == source);
        let sent = if let (Protocol::Udp, Some((socket, _))) = (proto, own) {
            socket.try_send_to(packet, destination).is_ok()
        } else {
            let leads_there = |way: &&Way| {
                let goes = way.only.is_none_or(|only| only == destination);
                way.proto == proto && way.source == source && goes
            };
            let way = self.ways.iter().find(leads_there);
            way.is_some_and(|way| way.out.try_send((destination, packet.to_vec())).is_ok())
        };
        self.dropped += u64::from(!sent);
    }

    /// Lost packets of this track are sent again from here on.
    pub fn keep(&mut self, ssrc: Ssrc) {
        self.kept.tracks.entry(*ssrc).or_default();
    }

    /// Nobody will miss anything of this track anymore.
    pub fn forget(&mut self, ssrc: Ssrc) {
        self.kept.tracks.remove(&*ssrc);
    }

    #[cfg(test)]
    pub fn kept_tracks(&self) -> usize {
        self.kept.tracks.len()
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

async fn connect_tcp(remote: SocketAddr, arrive: mpsc::Sender<Arrived>) -> io::Result<()> {
    let stream = TcpStream::connect(remote).await?;
    stream.set_nodelay(true)?;
    let local = stream.local_addr()?;
    let (mut reader, mut writer) = stream.into_split();
    let (out, mut outgoing) = mpsc::channel::<(SocketAddr, Vec<u8>)>(QUEUE);
    let way = Way {
        proto: Protocol::Tcp,
        source: local,
        only: Some(remote),
        candidate: Candidate::builder()
            .tcp()
            .host(local)
            .tcptype(TcpType::Active)
            .build(),
        out,
    };
    if arrive.send(Arrived::Way(way)).await.is_err() {
        return Ok(());
    }
    // Each packet has its length in front (RFC 4571).
    let read = async {
        loop {
            let length = reader.read_u16().await?;
            let mut data = vec![0; length.into()];
            reader.read_exact(&mut data).await?;
            let packet = Arrived::packet(Protocol::Tcp, remote, local, data);
            if arrive.send(packet).await.is_err() {
                return Ok(());
            }
        }
    };
    let write = async {
        while let Some((_, data)) = outgoing.recv().await {
            let length = (data.len() as u16).to_be_bytes();
            writer.write_all(&[&length[..], &data].concat()).await?;
        }
        Ok(())
    };
    // Over as soon as one of them is, which is also when nobody wants it anymore.
    tokio::select! {
        done = read => done,
        done = write => done,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use str0m::change::{SdpAnswer, SdpOffer};

    /// Two of them on this computer, with only IPv6 to reach each other.
    #[tokio::test]
    async fn connects_over_ipv6() {
        let mut ours = Peer::new(true, true, Vec::new(), Travel::Any);
        let mut theirs = Peer::new(true, false, Vec::new(), Travel::Any);
        let only_v6 = |sdp: String| {
            let keep = |line: &&str| !line.starts_with("a=candidate") || line.contains(" ::1 ");
            let lines: Vec<_> = sdp.lines().filter(keep).collect();
            assert!(lines.iter().any(|line| line.contains(" ::1 ")), "{sdp}");
            lines.join("\r\n") + "\r\n"
        };
        let mut change = ours.rtc.sdp_api();
        change.add_channel("test".into());
        let (offer, pending) = change.apply().unwrap();
        let offer = SdpOffer::from_sdp_string(&only_v6(offer.to_sdp_string())).unwrap();
        let answer = theirs.rtc.sdp_api().accept_offer(offer).unwrap();
        let answer = SdpAnswer::from_sdp_string(&only_v6(answer.to_sdp_string())).unwrap();
        ours.rtc.sdp_api().accept_answer(pending, answer).unwrap();
        let since = Instant::now();
        while !(ours.connected && theirs.connected) {
            assert!(since.elapsed() < Duration::from_secs(10));
            for peer in [&mut ours, &mut theirs] {
                while peer.poll().unwrap().is_some() {}
            }
            let wake = ours.wake().min(theirs.wake());
            tokio::select! {
                arrived = ours.arrival() => ours.receive(arrived).unwrap(),
                arrived = theirs.arrival() => theirs.receive(arrived).unwrap(),
                () = tokio::time::sleep_until(wake.into()) => {
                    ours.tick().unwrap();
                    theirs.tick().unwrap();
                }
            }
        }
    }

    #[test]
    fn keeps_packets_to_send_again() {
        let packet = |sequence: u16, ssrc: u8| {
            let [high, low] = sequence.to_be_bytes();
            vec![0x80, 111, high, low, 0, 0, 0, 0, 0, 0, 0, ssrc, 7]
        };
        let mut kept = Kept::default();
        kept.tracks.entry(1).or_default();
        for sequence in (65000..=65535).chain(0..2000) {
            kept.keep(&packet(sequence, 1));
            kept.keep(&packet(sequence, 2));
        }
        let now = Instant::now();
        assert_eq!(kept.take(1, 65535, now), Some(packet(65535, 1)));
        // Asked for twice at once, and again after a while.
        assert_eq!(kept.take(1, 65535, now), None);
        assert!(kept.take(1, 65535, now + AGAIN_AFTER).is_some());
        assert_eq!(kept.take(1, 65000, now), None);
        assert_eq!(kept.take(1, 2000, now), None);
        assert_eq!(kept.take(2, 5, now), None);
        // RTCP isn't kept.
        assert_eq!(rtp_of(&[0x80, 200, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]), None);
    }
}
