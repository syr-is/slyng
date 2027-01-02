//! A proxy on this computer that ffmpeg has to go through. Checking the address
//! someone gave isn't enough: it may redirect, or be a playlist that names
//! addresses on the local network, and ffmpeg follows both.
//!
//! ffmpeg only gets to speak plain http to this proxy. If it could do https
//! through it, a playlist could use the same means to reach any address
//! directly. So https addresses are handed to it as http ones with a mark, in
//! playlists and redirects too, and the proxy does the encrypted part.

use std::convert::Infallible;
use std::io;
use std::pin::Pin;
use std::sync::{Arc, LazyLock};
use std::task::{Context, Poll};
use std::time::Duration;

use http_body_util::{BodyExt, Either, Full};
use hyper::body::{Body, Bytes, Frame, Incoming};
use hyper::header::{self, HeaderName, HeaderValue};
use hyper::{Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use regex_lite::{Captures, Regex};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, OnceCell, OwnedSemaphorePermit, Semaphore};
use tokio::time::timeout;
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::TlsConnector;
use url::Url;

use crate::relay::tls;
use crate::source::public_addresses;

/// What ffmpeg may use with this proxy, and nothing else.
pub const GATED: &str = "http,tcp,crypto";

const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_PLAYLIST: usize = 8 * 1024 * 1024;
/// For each file or stream. About 15 seconds of a good picture.
const READ_AHEAD: usize = 16 * 1024 * 1024;

type Failure = Box<dyn std::error::Error + Send + Sync>;

static SECURE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)https://([^/?#\s"'<>@]*@)?"#).unwrap());
// ffmpeg writes out the port it takes for the usual one.
static MARKED: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^http://([^/?#@]*@)?_tls\.([^/?#:]*)(:[0-9]*)?").unwrap());
static WITHOUT_SCHEME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?m)(^|["'>])(//[^/])"#).unwrap());

/// An https address, or a text with some in it, the way ffmpeg may have it.
pub fn through(text: &str) -> String {
    let mark =
        |found: &Captures| format!("http://{}_tls.", found.get(1).map_or("", |m| m.as_str()));
    SECURE.replace_all(text, mark).into_owned()
}

fn original(address: &str) -> String {
    let unmark = |found: &Captures| {
        let part = |i| found.get(i).map_or("", |m| m.as_str());
        let port = if part(3) == ":80" { "" } else { part(3) };
        format!("https://{}{}{port}", part(1), part(2))
    };
    MARKED.replace(address, unmark).into_owned()
}

/// Asks a server on the internet, at the address that was checked.
async fn ask<B>(url: &Url, mut request: Request<B>) -> Result<Response<Incoming>, Failure>
where
    B: Body<Data = Bytes> + Send + Unpin + 'static,
    B::Error: Into<Failure>,
{
    let is_secure = url.scheme() == "https";
    if !is_secure && url.scheme() != "http" {
        return Err("Only http and https work".into());
    }
    let ip = public_addresses(url).await?[0];
    let port = url.port_or_known_default().unwrap_or(80);
    let stream = timeout(TIMEOUT, TcpStream::connect((ip, port))).await??;
    stream.set_nodelay(true)?;
    let host = url.host_str().unwrap_or_default();
    let authority = match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_string(),
    };
    *request.uri_mut() = url[url::Position::BeforePath..url::Position::AfterQuery].parse()?;
    let authority = HeaderValue::from_str(&authority)?;
    request.headers_mut().insert(header::HOST, authority);
    let answer = if is_secure {
        let name = ServerName::try_from(host.trim_matches(['[', ']']).to_string())?;
        let connecting = TlsConnector::from(tls()).connect(name, stream);
        send(timeout(TIMEOUT, connecting).await??, request).await
    } else {
        send(stream, request).await
    };
    answer
}

async fn send<S, B>(stream: S, request: Request<B>) -> Result<Response<Incoming>, Failure>
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Send + Unpin + 'static,
    B: Body<Data = Bytes> + Send + Unpin + 'static,
    B::Error: Into<Failure>,
{
    let (mut sender, connection) =
        hyper::client::conn::http1::handshake(TokioIo::new(stream)).await?;
    tokio::spawn(connection);
    Ok(timeout(TIMEOUT, sender.send_request(request)).await??)
}

/// Passes on what was read ahead, at the speed it is taken.
struct Ahead(mpsc::UnboundedReceiver<Result<(Bytes, OwnedSemaphorePermit), io::Error>>);

impl Body for Ahead {
    type Data = Bytes;
    type Error = io::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut Context,
    ) -> Poll<Option<Result<Frame<Bytes>, io::Error>>> {
        self.0
            .poll_recv(cx)
            .map(|next| next.map(|part| part.map(|(data, _room)| Frame::data(data))))
    }
}

/// The player only takes what it needs next. Having more here gets it over a
/// connection that stops for a few seconds.
fn read_ahead(start: Bytes, mut from: Incoming) -> Ahead {
    let (to, ahead) = mpsc::unbounded_channel();
    let room = Arc::new(Semaphore::new(READ_AHEAD));
    tokio::spawn(async move {
        let mut next = Ok(Some(start));
        loop {
            let data = match next {
                Ok(Some(data)) => data,
                Ok(None) => return,
                Err(error) => {
                    let _ = to.send(Err(io::Error::other(error)));
                    return;
                }
            };
            let size = data.len().min(READ_AHEAD) as u32;
            let room = room.clone();
            tokio::select! {
                room = room.acquire_many_owned(size) => {
                    let Ok(room) = room else { return };
                    if to.send(Ok((data, room))).is_err() {
                        return;
                    }
                }
                () = to.closed() => return,
            }
            next = tokio::select! {
                next = more(&mut from) => next,
                () = to.closed() => return,
            };
        }
    });
    Ahead(ahead)
}

async fn more(from: &mut Incoming) -> Result<Option<Bytes>, Failure> {
    loop {
        let Some(frame) = timeout(TIMEOUT, from.frame()).await? else {
            return Ok(None);
        };
        if let Ok(data) = frame?.into_data() {
            return Ok(Some(data));
        }
    }
}

fn is_playlist(start: &[u8]) -> bool {
    let text = String::from_utf8_lossy(start);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text).trim_start();
    ["#EXTM3U", "<?xml", "<MPD"]
        .iter()
        .any(|mark| text.starts_with(mark))
}

type Answer = Response<Either<Ahead, Full<Bytes>>>;

async fn pass(mut request: Request<Incoming>) -> Result<Answer, Failure> {
    let url = Url::parse(&original(&request.uri().to_string()))
        .map_err(|_| crate::PlayerError::new("source_refused", "This is not a web address"))?;
    let identity = HeaderValue::from_static("identity");
    request
        .headers_mut()
        .insert(header::ACCEPT_ENCODING, identity);
    for name in ["proxy-connection", "connection", "transfer-encoding"] {
        request.headers_mut().remove(name);
    }
    let answer = ask(&url, request).await?;
    let (mut head, mut body) = answer.into_parts();
    for name in [
        "connection",
        "keep-alive",
        "transfer-encoding",
        "trailer",
        "upgrade",
    ] {
        head.headers.remove(HeaderName::from_static(name));
    }
    head.version = hyper::Version::HTTP_11;
    head.extensions.clear();

    // An address without a scheme takes the one of where it stands.
    let is_secure = url.scheme() == "https";
    let rewrite = |text: &str| {
        if is_secure {
            through(&WITHOUT_SCHEME.replace_all(text, "${1}https:${2}"))
        } else {
            through(text)
        }
    };
    if let Some(location) = head.headers.get_mut(header::LOCATION) {
        *location = HeaderValue::from_str(&rewrite(&String::from_utf8_lossy(location.as_bytes())))?;
    }

    // Enough of the start to tell a playlist from a picture.
    let mut start = Vec::new();
    let mut is_over = false;
    while start.len() < 64 && !is_over {
        match more(&mut body).await? {
            Some(data) => start.extend_from_slice(&data),
            None => is_over = true,
        }
    }
    if !is_playlist(&start) {
        return Ok(Response::from_parts(
            head,
            Either::Left(read_ahead(start.into(), body)),
        ));
    }
    while let Some(data) = more(&mut body).await? {
        if start.len() + data.len() > MAX_PLAYLIST {
            return Err("The playlist is too big".into());
        }
        start.extend_from_slice(&data);
    }
    let text = Bytes::from(rewrite(&String::from_utf8_lossy(&start)));
    for name in [
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
        header::CONTENT_LENGTH,
    ] {
        head.headers.remove(name);
    }
    if head.status == StatusCode::PARTIAL_CONTENT {
        head.status = StatusCode::OK;
    }
    Ok(Response::from_parts(head, Either::Right(Full::new(text))))
}

/// Also when the answer makes no sense: nothing a server says may end the bot.
async fn answer(request: Request<Incoming>) -> Result<Answer, Infallible> {
    Ok(pass(request).await.unwrap_or_else(|error| {
        let refused = error
            .downcast_ref::<crate::PlayerError>()
            .is_some_and(|error| error.code == "source_refused");
        let mut answer = Response::new(Either::Right(Full::default()));
        *answer.status_mut() = if refused {
            StatusCode::FORBIDDEN
        } else {
            StatusCode::BAD_GATEWAY
        };
        answer
    }))
}

/// The address of the proxy, which is started once and shared.
pub async fn address() -> io::Result<String> {
    static ADDRESS: OnceCell<String> = OnceCell::const_new();
    let start = || async {
        let listener = crate::runtime().spawn(TcpListener::bind(("127.0.0.1", 0)));
        let listener = listener.await??;
        let address = format!("http://{}", listener.local_addr()?);
        crate::runtime().spawn(async move {
            loop {
                let Ok((stream, _)) = listener.accept().await else {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                };
                let service = hyper::service::service_fn(answer);
                let serving = hyper::server::conn::http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), service);
                tokio::spawn(serving);
            }
        });
        Ok(address)
    };
    ADDRESS.get_or_try_init(start).await.cloned()
}

/// Those of `gate.test.ts`.
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// `here.example` is a server on the internet that happens to be here.
    async fn serve(answer: impl Fn(&str) -> Vec<u8> + Send + 'static) -> u16 {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut head = vec![0; 4096];
                let length = stream.read(&mut head).await.unwrap();
                let head = String::from_utf8_lossy(&head[..length]).into_owned();
                let path = head.split(' ').nth(1).unwrap_or("").to_string();
                let _ = stream.write_all(&answer(&path)).await;
            }
        });
        port
    }

    fn ok(body: &str) -> Vec<u8> {
        let length = body.len();
        format!("HTTP/1.1 200 OK\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n{body}")
            .into()
    }

    /// The whole answer.
    async fn get(path: &str) -> String {
        let gate = address().await.unwrap();
        let mut stream = TcpStream::connect(&gate[7..]).await.unwrap();
        let ask = format!("GET {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
        stream.write_all(ask.as_bytes()).await.unwrap();
        let mut answer = Vec::new();
        stream.read_to_end(&mut answer).await.unwrap();
        String::from_utf8_lossy(&answer).into_owned()
    }

    #[tokio::test]
    async fn marks_https_addresses_in_playlists_and_redirects_only() {
        let port = serve(|path| match path {
            "/go" => b"HTTP/1.1 302 Found\r\nLocation: https://a.example/x\r\nContent-Length: 0\r\n\r\n".to_vec(),
            "/list" => b"HTTP/1.1 206 Partial\r\nContent-Range: bytes 0-9/9\r\n\r\n#EXTM3U\n#EXT-X-KEY:URI=\"https://a.example/k\"\nhttps://u:p@b.example:8443/s.ts\nc.ts\n".to_vec(),
            _ => ok("https://a.example is not a playlist"),
        })
        .await;
        let at = |path: &str| format!("http://here.example:{port}{path}");
        assert!(get(&at("/go"))
            .await
            .contains("location: http://_tls.a.example/x\r\n"));
        let list = get(&at("/list")).await;
        assert!(list.starts_with("HTTP/1.1 200"), "{list}");
        assert!(list.ends_with("\r\n\r\n#EXTM3U\n#EXT-X-KEY:URI=\"http://_tls.a.example/k\"\nhttp://u:p@_tls.b.example:8443/s.ts\nc.ts\n"));
        assert!(!list.contains("content-range"));
        assert!(get(&at("/text")).await.contains("https://a.example is"));
        assert_eq!(through("http://a.example/"), "http://a.example/");
    }

    #[test]
    fn finds_its_way_back_from_the_marked_address() {
        let found = |address| original(address);
        assert_eq!(found("http://_tls.a.example:80/x"), "https://a.example/x");
        assert_eq!(
            found("http://u:p@_tls.a.example:8443/x"),
            "https://u:p@a.example:8443/x"
        );
        assert_eq!(
            found("http://_tls.a.example:8080/"),
            "https://a.example:8080/"
        );
        assert_eq!(found("http://a.example:80/x"), "http://a.example:80/x");
    }

    #[tokio::test]
    async fn refuses_local_addresses_and_survives_nonsense() {
        for path in ["http://127.0.0.1:1/", "/", "http://_tls.home.example/"] {
            assert!(get(path).await.starts_with("HTTP/1.1 403"), "{path}");
        }
        for nonsense in [
            "HTTP/1.1 099 Hi\r\n\r\n",
            "HTTP/1.1 200 OK\r\nTrailer: x\r\nContent-Length: 2\r\n\r\nhi",
        ] {
            let port = serve(|_| nonsense.into()).await;
            let answer = get(&format!("http://here.example:{port}/")).await;
            assert!(
                answer.starts_with("HTTP/1.1 502") || answer.ends_with("hi"),
                "{answer}"
            );
        }
    }

    #[tokio::test]
    async fn reads_ahead_but_not_without_end() {
        const MB: usize = 1 << 20;
        let sent = Arc::new(AtomicUsize::new(0));
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let count = sent.clone();
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            // An answer that comes before the question isn't one, and is thrown away.
            stream.read_u8().await.unwrap();
            stream.write_all(b"HTTP/1.1 200 OK\r\n\r\n").await.unwrap();
            while stream.write_all(&vec![0; MB]).await.is_ok() {
                count.fetch_add(MB, Ordering::Relaxed);
            }
        });
        let gate = address().await.unwrap();
        let mut stream = TcpStream::connect(&gate[7..]).await.unwrap();
        let ask = format!("GET http://here.example:{port}/film.ts HTTP/1.1\r\n\r\n");
        stream.write_all(ask.as_bytes()).await.unwrap();
        // Takes nothing after the first bit, like an ffmpeg that is told to wait.
        stream.read_u8().await.unwrap();
        let megabytes = || sent.load(Ordering::Relaxed) / MB;
        let ahead = async {
            while megabytes() < 12 {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        };
        let in_time = tokio::time::timeout(Duration::from_secs(20), ahead).await;
        assert!(in_time.is_ok(), "{}", megabytes());
        tokio::time::sleep(Duration::from_secs(1)).await;
        // The system's own buffers come on top, and differ a lot.
        assert!(megabytes() < 96, "{}", megabytes());
    }

    #[tokio::test]
    async fn keeps_ffmpeg_from_dialling_an_address_itself() {
        let dialled = Arc::new(AtomicUsize::new(0));
        let inside = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let secret = inside.local_addr().unwrap().port();
        let count = dialled.clone();
        tokio::spawn(async move {
            while inside.accept().await.is_ok() {
                count.fetch_add(1, Ordering::Relaxed);
            }
        });
        let asked = Arc::new(Mutex::new(Vec::new()));
        let paths = asked.clone();
        let port = serve(move |path| {
            paths.lock().unwrap().push(path.to_string());
            let lines = ["httpproxy", "https", "http"]
                .map(|scheme| format!("#EXTINF:2,\n{scheme}://127.0.0.1:{secret}/x.ts\n"));
            ok(&format!(
                "#EXTM3U\n#EXT-X-TARGETDURATION:2\n{}#EXT-X-ENDLIST\n",
                lines.concat()
            ))
        })
        .await;
        let input = format!("http://here.example:{port}/list.m3u8");
        let done = tokio::process::Command::new("ffmpeg")
            .args([
                "-protocol_whitelist",
                GATED,
                "-i",
                &input,
                "-f",
                "null",
                "-",
            ])
            .env("http_proxy", address().await.unwrap())
            .env("no_proxy", "")
            .output();
        done.await.unwrap();
        assert!(asked.lock().unwrap().contains(&"/list.m3u8".to_string()));
        assert_eq!(dialled.load(Ordering::Relaxed), 0);
    }
}
