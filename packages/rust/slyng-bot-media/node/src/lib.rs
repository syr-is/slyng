//! The trial for Node. Only translates between JavaScript and the crate.

use std::sync::Arc;

use napi::bindgen_prelude::{Buffer, Error, Result};
use napi_derive::napi;
use slyng_bot_media as media;

fn failed(error: impl std::fmt::Display) -> Error {
    Error::from_reason(error.to_string())
}

#[napi(object)]
pub struct JoinOptions {
    pub url: String,
    pub token: String,
    pub key: Buffer,
    pub key_index: u32,
    pub their_key: Option<Buffer>,
    pub only_tcp: Option<bool>,
}

#[napi]
pub struct Broadcast(Arc<media::Broadcast>);

#[napi]
impl Broadcast {
    #[napi(factory)]
    pub fn test_picture(codecs: Vec<String>, bitrate: u32) -> Result<Self> {
        let _inside = media::runtime().enter();
        let codecs: Vec<_> = codecs
            .iter()
            .filter_map(|name| media::Codec::parse(name))
            .collect();
        media::Broadcast::test_picture(&codecs, bitrate)
            .map(|b| Self(Arc::new(b)))
            .map_err(failed)
    }
    #[napi]
    pub fn stop(&self) {
        self.0.stop();
    }
}

#[napi]
pub struct Call(Arc<media::Call>);

#[napi]
pub async fn join(options: JoinOptions) -> Result<Call> {
    let options = media::JoinOptions {
        url: options.url,
        token: options.token,
        key: options.key.to_vec(),
        key_index: options.key_index as u8,
        their_key: options.their_key.map(|key| key.to_vec()),
        only_tcp: options.only_tcp.unwrap_or(false),
    };
    let call = media::runtime().spawn(media::Call::join(options)).await;
    call.map_err(failed)?
        .map(|call| Call(Arc::new(call)))
        .map_err(failed)
}

#[napi]
impl Call {
    #[napi]
    pub async fn attach(&self, source: &Broadcast) -> Result<()> {
        let (call, source) = (self.0.clone(), source.0.clone());
        media::runtime()
            .spawn(async move { call.attach(&source).await })
            .await
            .map_err(failed)?
            .map_err(failed)
    }
    #[napi]
    pub fn tell(&self, topic: String, payload: Buffer) {
        self.0.tell(&topic, payload.to_vec());
    }
    /// As JSON.
    #[napi]
    pub fn stats(&self) -> String {
        self.0.stats().to_json().to_string()
    }
    #[napi]
    pub fn leave(&self) {
        self.0.leave();
    }
}
