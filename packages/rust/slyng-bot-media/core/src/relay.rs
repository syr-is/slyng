//! TURN: a server that passes packets on, for networks that let nothing else
//! through. Over UDP, TCP or TLS.

use std::io;
use std::net::SocketAddr;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::{TcpStream, UdpSocket};
use tokio::sync::mpsc;
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::rustls::{self, ClientConfig, RootCertStore};
use tokio_rustls::TlsConnector;
use turn_client_proto::api::{
    Transmit, TurnClientApi, TurnConfig, TurnEvent, TurnPollRet, TurnRecvRet,
};
use turn_client_proto::prelude::DelayedTransmitBuild;
use turn_client_proto::stun::types::TransportType;
use turn_client_proto::tcp::TurnClientTcp;
use turn_client_proto::types::TurnCredentials;
use turn_client_proto::udp::TurnClientUdp;

use crate::peer::{Arrived, Way, QUEUE};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// It wants to be asked this often, at least.
const TICK: Duration = Duration::from_secs(1);

/// The certificates we trust: those of the system and those Mozilla lists, as
/// small systems often come without any.
pub fn tls() -> Arc<ClientConfig> {
    static CONFIG: OnceLock<Arc<ClientConfig>> = OnceLock::new();
    let make = || {
        let mut roots = RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        roots.add_parsable_certificates(rustls_native_certs::load_native_certs().certs);
        let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
        let config = ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .expect("the provider has these versions")
            .with_root_certificates(roots)
            .with_no_client_auth();
        Arc::new(config)
    };
    CONFIG.get_or_init(make).clone()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Over {
    Udp,
    Tcp,
    Tls,
}

#[derive(Clone, Debug)]
pub struct Server {
    over: Over,
    host: String,
    port: u16,
    username: String,
    password: String,
}

impl Server {
    /// From an address such as `turns:turn.example.org:443?transport=tcp`. None
    /// for STUN servers, which we don't need: the call server sees our address.
    pub fn parse(url: &str, username: &str, password: &str) -> Option<Self> {
        let (scheme, rest) = url.split_once(':')?;
        let (authority, query) = rest.split_once('?').unwrap_or((rest, ""));
        let is_tcp = query.split('&').any(|part| part == "transport=tcp");
        let over = match scheme {
            "turn" if is_tcp => Over::Tcp,
            "turn" => Over::Udp,
            "turns" => Over::Tls,
            _ => return None,
        };
        let usual = if over == Over::Tls { 5349 } else { 3478 };
        let has_port = !authority.ends_with(']');
        let (host, port) = match authority.rsplit_once(':').filter(|_| has_port) {
            Some((host, port)) => (host, port.parse().ok()?),
            None => (authority, usual),
        };
        Some(Self {
            over,
            host: host.trim_matches(['[', ']']).into(),
            port,
            username: username.into(),
            password: password.into(),
        })
    }

    /// Gets an address there and passes packets on until nobody takes them. Over
    /// IPv4 and IPv6 if the server has both, as only one of them may work.
    pub async fn run(self, arrive: mpsc::Sender<Arrived>) {
        let host = (&self.host[..], self.port);
        let Ok(found) = tokio::net::lookup_host(host).await else {
            return;
        };
        let found: Vec<_> = found.collect();
        let first = |is_it: fn(&SocketAddr) -> bool| found.iter().copied().find(is_it);
        for server in [first(SocketAddr::is_ipv4), first(SocketAddr::is_ipv6)] {
            if let Some(server) = server {
                tokio::spawn(self.clone().run_at(server, arrive.clone()));
            }
        }
    }

    async fn run_at(self, server: SocketAddr, arrive: mpsc::Sender<Arrived>) -> io::Result<()> {
        let config = TurnConfig::new(TurnCredentials::new(&self.username, &self.password));
        if self.over == Over::Udp {
            let socket = UdpSocket::bind(match server {
                SocketAddr::V4(_) => "0.0.0.0:0",
                SocketAddr::V6(_) => "[::]:0",
            })
            .await?;
            socket.connect(server).await?;
            let local = socket.local_addr()?;
            let client = TurnClientUdp::allocate(local, server, config);
            return pass(client, Datagrams(socket), arrive).await;
        }
        let stream = tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect(server)).await??;
        stream.set_nodelay(true)?;
        let local = stream.local_addr()?;
        let client = TurnClientTcp::allocate(local, server, config);
        if self.over == Over::Tcp {
            return pass(client, Stream::new(stream), arrive).await;
        }
        let name = ServerName::try_from(self.host).map_err(io::Error::other)?;
        let connecting = TlsConnector::from(tls()).connect(name, stream);
        let stream = tokio::time::timeout(CONNECT_TIMEOUT, connecting).await??;
        pass(client, Stream::new(stream), arrive).await
    }
}

trait Carrier {
    /// Can be given up on halfway without losing anything.
    async fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize>;
    async fn write(&mut self, data: &[u8]) -> io::Result<()>;
}

struct Datagrams(UdpSocket);

impl Carrier for Datagrams {
    async fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        loop {
            match self.0.recv(buffer).await {
                // A note that an earlier packet didn't arrive.
                Err(error) if error.kind() == io::ErrorKind::ConnectionRefused => {}
                other => return other,
            }
        }
    }
    async fn write(&mut self, data: &[u8]) -> io::Result<()> {
        // As lost as if it had been lost on the way.
        let _ = self.0.send(data).await;
        Ok(())
    }
}

struct Stream {
    reader: tokio::io::ReadHalf<Box<dyn Duplex>>,
    writer: tokio::io::WriteHalf<Box<dyn Duplex>>,
}

trait Duplex: AsyncRead + AsyncWrite + Send + Unpin {}
impl<T: AsyncRead + AsyncWrite + Send + Unpin> Duplex for T {}

impl Stream {
    fn new(stream: impl Duplex + 'static) -> Self {
        let (reader, writer) = tokio::io::split(Box::new(stream) as Box<dyn Duplex>);
        Self { reader, writer }
    }
}

impl Carrier for Stream {
    async fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        match self.reader.read(buffer).await? {
            0 => Err(io::ErrorKind::UnexpectedEof.into()),
            length => Ok(length),
        }
    }
    async fn write(&mut self, data: &[u8]) -> io::Result<()> {
        self.writer.write_all(data).await?;
        self.writer.flush().await
    }
}

async fn pass(
    mut client: impl TurnClientApi,
    mut carrier: impl Carrier,
    arrive: mpsc::Sender<Arrived>,
) -> io::Result<()> {
    let started = Instant::now();
    // The library counts from a moment of its own.
    let base = turn_client_proto::types::Instant::from_std(started);
    let clock = || base + started.elapsed();
    let transport = client.transport();
    let (local, server) = (client.local_addr(), client.remote_addr());
    let (out, mut outgoing) = mpsc::channel::<(SocketAddr, Vec<u8>)>(QUEUE);
    let mut buffer = vec![0; 1 << 16];
    let mut relayed = None;
    let mut asked = Vec::new();
    loop {
        let wait = match client.poll(clock()) {
            TurnPollRet::WaitUntil(at) => at.saturating_duration_since(clock()).min(TICK),
            TurnPollRet::Closed => return Ok(()),
            _ => TICK,
        };
        while let Some(packet) = client.poll_transmit(clock()) {
            carrier.write(packet.data.as_ref()).await?;
        }
        while let Some(event) = client.poll_event() {
            match event {
                TurnEvent::AllocationCreated(TransportType::Udp, address) => {
                    relayed = Some(address);
                    let way = Way::relay(address, local, out.clone());
                    if arrive.send(Arrived::Way(way)).await.is_err() {
                        return Ok(());
                    }
                }
                TurnEvent::AllocationCreateFailed(_) => {
                    return Err(io::Error::other("the TURN server refused"))
                }
                _ => {}
            }
        }
        tokio::select! {
            read = carrier.read(&mut buffer) => {
                let data = &buffer[..read?];
                let packet = Transmit::new(data, transport, server, local);
                let received = client.recv(packet, clock());
                let Some(relayed) = relayed else { continue };
                if let TurnRecvRet::PeerData(from) = received {
                    let data = from.data().to_vec();
                    let packet = Arrived::packet(str0m::net::Protocol::Udp, from.peer, relayed, data);
                    if arrive.send(packet).await.is_err() {
                        break;
                    }
                }
                while let Some(from) = client.poll_recv(clock()) {
                    let data = from.data().to_vec();
                    let packet = Arrived::packet(str0m::net::Protocol::Udp, from.peer, relayed, data);
                    if arrive.send(packet).await.is_err() {
                        break;
                    }
                }
            }
            packet = outgoing.recv() => {
                let Some((to, data)) = packet else { break };
                if !asked.contains(&to) {
                    asked.push(to);
                    // Until the server agrees, packets to there are lost, and ICE asks again.
                    let _ = client.bind_channel(TransportType::Udp, to, clock());
                }
                if let Ok(Some(packet)) = client.send_to(TransportType::Udp, to, data, clock()) {
                    carrier.write(&packet.data.build()).await?;
                }
            }
            () = arrive.closed() => break,
            () = tokio::time::sleep(wait) => {}
        }
    }
    // Free the address at once, and not when it runs out.
    if client.delete(clock()).is_ok() {
        while let Some(packet) = client.poll_transmit(clock()) {
            carrier.write(packet.data.as_ref()).await?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_addresses_of_servers() {
        let read = |url| {
            Server::parse(url, "u", "p").map(|server| (server.over, server.host, server.port))
        };
        let host = || "turn.example.org".to_string();
        assert_eq!(
            read("turn:turn.example.org"),
            Some((Over::Udp, host(), 3478))
        );
        let tcp = "turn:turn.example.org:80?transport=tcp";
        assert_eq!(read(tcp), Some((Over::Tcp, host(), 80)));
        let tls = "turns:turn.example.org:443?transport=tcp";
        assert_eq!(read(tls), Some((Over::Tls, host(), 443)));
        assert_eq!(
            read("turns:turn.example.org"),
            Some((Over::Tls, host(), 5349))
        );
        assert_eq!(
            read("turn:[2001:db8::1]"),
            Some((Over::Udp, "2001:db8::1".into(), 3478))
        );
        assert_eq!(
            read("turn:[2001:db8::1]:5"),
            Some((Over::Udp, "2001:db8::1".into(), 5))
        );
        assert_eq!(read("stun:turn.example.org"), None);
    }
}
