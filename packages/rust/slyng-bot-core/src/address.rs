//! Where a bot connects to, and whether its token is safe on the way.

use crate::errors::Failure;

fn is_local(host: &str) -> bool {
    let octets: Vec<&str> = host.split('.').collect();
    let number = |part: &&str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
    host == "localhost"
        || host.ends_with(".localhost")
        || host == "[::1]"
        || (octets.len() == 4 && octets[0] == "127" && octets.iter().all(number))
}

/// The parts come from the host's own URL parser. An empty `port` is the usual one.
pub fn check_address(
    scheme: &str,
    host: &str,
    port: &str,
    allow_insecure: bool,
) -> Result<(String, bool), Failure> {
    let secure = scheme == "https";
    if !secure && scheme != "http" {
        let why = "The url has to start with https:// or http://";
        return Err(Failure::new("bad_url", why));
    }
    if !secure && !allow_insecure && !is_local(host) {
        return Err(Failure::new("insecure_url", format!("The token would travel unencrypted to {host}. Use https://, or set allowInsecure if you trust the network in between")));
    }
    let port = match port {
        "" if secure => "443",
        "" => "80",
        port => port,
    };
    Ok((format!("{host}:{port}"), secure))
}

/// The token without spaces around it. gRPC would refuse other characters with an error that
/// quotes them.
pub fn check_token(token: &str) -> Result<String, Failure> {
    let token = token.trim();
    if token.is_empty() {
        return Err(Failure::new("bad_token", "There is no token"));
    }
    if !token.bytes().all(|b| (0x21..=0x7e).contains(&b)) {
        let why = "The token has characters that no token has";
        return Err(Failure::new("bad_token", why));
    }
    Ok(token.into())
}
