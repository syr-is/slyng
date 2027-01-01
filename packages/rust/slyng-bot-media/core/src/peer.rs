//! One WebRTC connection with its sockets. str0m does the protocol, and has no
//! sockets, clocks or threads of its own.

use std::io;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::time::{Duration, Instant};

use str0m::bwe::Bitrate;
use str0m::format::Codec as Format;
use str0m::net::{Protocol, Receive, TcpType};
use str0m::{Candidate, Event, Input, Output, Rtc};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpStream, UdpSocket};
use tokio::sync::mpsc;

const START_BITRATE: u64 = 3_000_000;
/// Packets waiting for a TCP connection. More are dropped, as UDP would.
const TCP_QUEUE: usize = 512;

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
                .enable_bwe(Some(Bitrate::bps(START_BITRATE)));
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
                Output::Event(event) => return Ok(Some(event)),
                Output::Transmit(packet) => {
                    let sent = if packet.proto == Protocol::Udp {
                        self.udp
                            .try_send_to(&packet.contents, packet.destination)
                            .is_ok()
                    } else {
                        let way = self.tcp.iter().find(|tcp| {
                            tcp.local == packet.source && tcp.remote == packet.destination
                        });
                        let length = (packet.contents.len() as u16).to_be_bytes();
                        way.is_some_and(|tcp| {
                            tcp.out
                                .try_send([&length[..], &packet.contents].concat())
                                .is_ok()
                        })
                    };
                    self.dropped += u64::from(!sent);
                }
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
