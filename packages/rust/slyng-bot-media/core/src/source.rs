//! Decides what the player may open, and turns it into arguments for ffmpeg.
//! Someone in a chat may have picked the address, and ffmpeg would open
//! anything: files, this computer's own services, other machines at home.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use tokio::io::AsyncRead;
use url::Url;

use crate::error::PlayerError;
use crate::gate;

pub type Bytes = Box<dyn AsyncRead + Send + Unpin>;

pub enum PlaySource {
    /// A path or an address.
    Address(String),
    /// The bytes of a file.
    Stream(Bytes),
    /// Your own ffmpeg arguments up to and including `-i`. They aren't checked.
    Input(Vec<String>),
}

#[derive(Clone, Debug, Default)]
pub struct SourceOptions {
    /// Allow paths and `file:` addresses. Only for what the bot itself picks.
    pub allow_files: bool,
    /// Allow addresses on this computer and the network it is in.
    pub allow_local: bool,
    /// What to tell web servers we are.
    pub user_agent: Option<String>,
    /// Where ffmpeg is, if not where the system looks for programs.
    pub ffmpeg: Option<String>,
}

const NOT_PUBLIC: [(Ipv4Addr, u32); 15] = [
    (Ipv4Addr::new(0, 0, 0, 0), 8),
    (Ipv4Addr::new(10, 0, 0, 0), 8),
    (Ipv4Addr::new(100, 64, 0, 0), 10),
    (Ipv4Addr::new(127, 0, 0, 0), 8),
    (Ipv4Addr::new(169, 254, 0, 0), 16),
    (Ipv4Addr::new(172, 16, 0, 0), 12),
    (Ipv4Addr::new(192, 0, 0, 0), 24),
    (Ipv4Addr::new(192, 0, 2, 0), 24),
    (Ipv4Addr::new(192, 88, 99, 0), 24),
    (Ipv4Addr::new(192, 168, 0, 0), 16),
    (Ipv4Addr::new(198, 18, 0, 0), 15),
    (Ipv4Addr::new(198, 51, 100, 0), 24),
    (Ipv4Addr::new(203, 0, 113, 0), 24),
    (Ipv4Addr::new(224, 0, 0, 0), 4),
    (Ipv4Addr::new(240, 0, 0, 0), 4),
];
/// Parts of what is handed out that wrap an IPv4 address or are for examples.
const NOT_PUBLIC_6: [(Ipv6Addr, u32); 4] = [
    (Ipv6Addr::new(0x2001, 0, 0, 0, 0, 0, 0, 0), 23),
    (Ipv6Addr::new(0x2001, 0xdb8, 0, 0, 0, 0, 0, 0), 32),
    (Ipv6Addr::new(0x2002, 0, 0, 0, 0, 0, 0, 0), 16),
    (Ipv6Addr::new(0x3fff, 0, 0, 0, 0, 0, 0, 0), 20),
];

pub fn is_public_address(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(own) => {
            let is_in = |(net, bits): &(Ipv4Addr, u32)| {
                own.to_bits() >> (32 - bits) == net.to_bits() >> (32 - bits)
            };
            !NOT_PUBLIC.iter().any(is_in)
        }
        IpAddr::V6(own) => {
            let is_in = |(net, bits): &(Ipv6Addr, u32)| {
                own.to_bits() >> (128 - bits) == net.to_bits() >> (128 - bits)
            };
            // Only 2000::/3 is handed out to the public internet.
            own.segments()[0] >> 13 == 1 && !NOT_PUBLIC_6.iter().any(is_in)
        }
    }
}

#[cfg(not(test))]
async fn look_up(name: &str) -> Option<Vec<IpAddr>> {
    let found = tokio::net::lookup_host((name, 0)).await.ok()?;
    Some(found.map(|address| address.ip()).collect())
}

/// Servers on the internet that happen to be here, and some that aren't.
#[cfg(test)]
async fn look_up(name: &str) -> Option<Vec<IpAddr>> {
    let found: &[&str] = match name {
        "here.example" => return Some(vec![Ipv4Addr::LOCALHOST.into()]),
        "tv.example" => &["93.184.215.14"],
        "home.example" => &["192.168.1.1"],
        "both.example" => &["93.184.215.14", "10.0.0.7"],
        "localhost.example" => &["127.0.0.1"],
        _ => return None,
    };
    Some(found.iter().map(|ip| ip.parse().unwrap()).collect())
}

/// The addresses of a host. Fails if any of them isn't on the internet.
pub async fn public_addresses(url: &Url) -> Result<Vec<IpAddr>, PlayerError> {
    let refused = || {
        PlayerError::new(
            "source_refused",
            "Addresses on the local network are not allowed",
        )
    };
    let mut found = match url.host() {
        Some(url::Host::Ipv4(ip)) => vec![IpAddr::from(ip)],
        Some(url::Host::Ipv6(ip)) => vec![IpAddr::from(ip)],
        Some(url::Host::Domain(name)) => look_up(name).await.ok_or_else(|| {
            PlayerError::new("source_failed", format!("There is no server called {name}"))
        })?,
        None => Vec::new(),
    };
    #[cfg(test)]
    if url.host_str() == Some("here.example") {
        return Ok(found);
    }
    if found.is_empty() || !found.iter().all(|ip| is_public_address(*ip)) {
        return Err(refused());
    }
    // Not every home has IPv6.
    found.sort_by_key(IpAddr::is_ipv6);
    Ok(found)
}

fn scheme_of(text: &str) -> Option<String> {
    let (scheme, _) = text.split_once(':')?;
    let mut chars = scheme.chars();
    let is_first_fine = chars.next().is_some_and(|c| c.is_ascii_alphabetic());
    let is_rest_fine = chars.all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c));
    // One letter is a Windows drive.
    (is_first_fine && is_rest_fine && scheme.len() > 1).then(|| scheme.to_ascii_lowercase())
}

/// Checked, and in a form ffmpeg can't take for anything else. True if it is on
/// the web.
pub async fn check_source(
    source: &str,
    options: &SourceOptions,
) -> Result<(String, bool), PlayerError> {
    let refuse = |why: &str| Err(PlayerError::new("source_refused", why));
    let text = source.trim();
    let scheme = scheme_of(text);
    match scheme.as_deref() {
        None | Some("file") => {
            if !options.allow_files {
                return refuse("Playing files is not allowed, only web addresses");
            }
            if text.is_empty() {
                return refuse("There is nothing to play");
            }
            let path = match scheme {
                Some(_) => Url::parse(text)
                    .ok()
                    .and_then(|url| url.to_file_path().ok()),
                None => std::path::absolute(text).ok(),
            };
            match path {
                Some(path) => Ok((format!("file:{}", path.display()), false)),
                None => refuse("This is not a path"),
            }
        }
        Some("http" | "https") => {
            let Ok(url) = Url::parse(text) else {
                return refuse("This is not a web address");
            };
            if !options.allow_local {
                public_addresses(&url).await?;
            }
            Ok((url.into(), true))
        }
        Some(other) => refuse(&format!("Only http and https addresses work, not {other}")),
    }
}

/// What ffmpeg gets to open.
#[derive(Default)]
pub struct Input {
    address: Option<String>,
    own: Vec<String>,
    user_agent: Option<String>,
    is_gated: bool,
    pub env: Vec<(&'static str, String)>,
    pub stream: Option<Bytes>,
    pub remote: bool,
    /// Can be opened again, at another place.
    pub seekable: bool,
    /// Has more than one input in it, maybe.
    pub any_input: bool,
}

pub async fn open_input(source: PlaySource, options: &SourceOptions) -> Result<Input, PlayerError> {
    let address = match source {
        PlaySource::Input(own) => {
            return Ok(Input {
                own,
                any_input: true,
                ..Default::default()
            })
        }
        PlaySource::Stream(stream) => {
            let own = ["-protocol_whitelist", "pipe,crypto", "-i", "pipe:0"];
            return Ok(Input {
                own: own.map(String::from).into(),
                stream: Some(stream),
                ..Default::default()
            });
        }
        PlaySource::Address(address) => address,
    };
    let (address, remote) = check_source(&address, options).await?;
    let is_gated = remote && !options.allow_local;
    let env = if is_gated {
        let gate = gate::address()
            .await
            .map_err(|error| PlayerError::new("source_failed", error.to_string()))?;
        vec![("http_proxy", gate), ("no_proxy", String::new())]
    } else {
        Vec::new()
    };
    Ok(Input {
        address: Some(if is_gated {
            gate::through(&address)
        } else {
            address
        }),
        user_agent: options.user_agent.clone(),
        is_gated,
        env,
        remote,
        seekable: true,
        ..Default::default()
    })
}

impl Input {
    /// ffmpeg's arguments up to `-i`, given where to start.
    pub fn args(&self, start: f64, tolerant: bool) -> Vec<String> {
        let Some(address) = &self.address else {
            return self.own.clone();
        };
        let mut args = vec!["-protocol_whitelist"];
        args.push(match (self.is_gated, self.remote) {
            (true, _) => gate::GATED,
            (_, true) => "http,https,tcp,tls,crypto",
            _ => "file,crypto",
        });
        if self.remote {
            args.extend(["-rw_timeout", "15000000", "-reconnect", "1"]);
            args.extend(["-reconnect_streamed", "1", "-reconnect_delay_max", "5"]);
            if let Some(agent) = &self.user_agent {
                args.extend(["-user_agent", agent]);
            }
        }
        // It can't open files whatever they are called, so any name will do.
        if tolerant {
            args.extend(["-allowed_extensions", "ALL", "-extension_picky", "0"]);
        }
        let from = format!("{:.3}", start / 1000.0);
        if start > 0.0 {
            args.extend(["-ss", &from]);
        }
        args.extend(["-i", address]);
        args.into_iter().map(String::from).collect()
    }
}

/// Those of `source.test.ts`.
#[cfg(test)]
mod tests {
    use super::*;

    async fn check(
        source: &str,
        allow_files: bool,
        allow_local: bool,
    ) -> Result<(String, bool), &'static str> {
        let options = SourceOptions {
            allow_files,
            allow_local,
            ..Default::default()
        };
        check_source(source, &options)
            .await
            .map_err(|error| error.code)
    }

    #[tokio::test]
    async fn allows_addresses_on_the_internet() {
        let found = check("https://tv.example/a b.m3u8?x=1", false, false).await;
        assert_eq!(
            found,
            Ok(("https://tv.example/a%20b.m3u8?x=1".into(), true))
        );
    }

    #[tokio::test]
    async fn refuses_everything_else() {
        for source in [
            "/etc/passwd",
            "film.mp4",
            "",
            "C:\\film.mp4",
            "file:///etc/passwd",
            "FILE:/etc/passwd",
            "concat:/etc/passwd|/etc/hosts",
            "pipe:0",
            "data:text/plain,hi",
            "rtmp://tv.example/live",
            "subfile,,start,0,end,0,,:/etc/passwd",
            "-i",
            "http://",
        ] {
            assert_eq!(
                check(source, false, false).await,
                Err("source_refused"),
                "{source}"
            );
        }
    }

    #[tokio::test]
    async fn refuses_the_local_network_unless_allowed() {
        for source in [
            "http://localhost.example",
            "http://127.0.0.1/",
            "http://2130706433/",
            "http://0x7f.1/",
            "http://[::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://169.254.169.254/latest/meta-data",
            "http://home.example/",
            "http://both.example/",
            "http://user:secret@10.1.2.3:8080/",
        ] {
            assert_eq!(
                check(source, false, false).await,
                Err("source_refused"),
                "{source}"
            );
            assert!(check(source, false, true).await.unwrap().1, "{source}");
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn allows_files_if_told_to_but_nothing_that_only_looks_like_one() {
        let here = std::env::current_dir().unwrap();
        let path = format!("file:{}/a.mp4", here.display());
        assert_eq!(check("a.mp4", true, false).await, Ok((path, false)));
        let path = "file:/a b.mp4".to_string();
        assert_eq!(
            check("file:///a%20b.mp4", true, false).await,
            Ok((path, false))
        );
        assert_eq!(
            check("concat:a|b", true, false).await,
            Err("source_refused")
        );
    }

    #[test]
    fn knows_which_addresses_are_public() {
        let is_public = |ip: &&str| is_public_address(ip.parse().unwrap());
        let local = [
            "100.64.1.1",
            "172.31.0.1",
            "224.0.0.1",
            "0.0.0.0",
            "fe80::1",
            "fd00::1",
        ];
        let wrapped = [
            "64:ff9b::7f00:1",
            "2002:7f00:1::",
            "2001:db8::1",
            "::",
            "2001:0:1::",
        ];
        assert!(!local.iter().chain(&wrapped).any(|ip| is_public(ip)));
        assert!(["8.8.8.8", "172.32.0.1", "2606:4700::1111"]
            .iter()
            .all(|ip| is_public(ip)));
    }
}
