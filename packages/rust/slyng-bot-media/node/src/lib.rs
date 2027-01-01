//! The crate for Node. Only translates between JavaScript and Rust: what the
//! classes are like is up to `native.ts` in `@slyng/bot`, which has to be of the
//! same version as this.

use std::future::Future;
use std::sync::Arc;

use media::host::{member_json, Feeder, Host};
use media::{Listen, PlayerError, Refusal};
use napi::bindgen_prelude::{Buffer, Error, Function, Result};
use napi_derive::napi;
use serde_json::{json, Value};
use slyng_bot_media as media;

/// JavaScript makes the right error from this.
fn failed(code: Option<&str>, message: &str) -> Error {
    Error::from_reason(json!({ "code": code, "message": message }).to_string())
}

fn refused(error: PlayerError) -> Error {
    failed(Some(error.code), &error.message)
}

fn invalid(error: impl std::fmt::Display) -> Error {
    failed(Some("invalid"), &error.to_string())
}

/// On our own threads, as that is where the sockets are.
async fn inside<T: Send + 'static>(work: impl Future<Output = T> + Send + 'static) -> Result<T> {
    let work = media::runtime().spawn(work);
    work.await.map_err(|error| failed(None, &error.to_string()))
}

#[napi]
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[napi(object)]
pub struct Event {
    pub key: f64,
    pub name: String,
    /// JSON.
    pub values: String,
    pub data: Option<Buffer>,
}

#[napi(js_name = "Host")]
pub struct JsHost(Arc<Host>);

#[napi]
impl JsHost {
    /// `wake` is called when something happened, and doesn't keep Node running.
    #[napi(constructor)]
    pub fn new(wake: Function<(), ()>) -> Result<Self> {
        use napi::threadsafe_function::ThreadsafeFunctionCallMode::NonBlocking;
        let wake = wake.build_threadsafe_function().weak::<true>().build()?;
        Ok(Self(Host::new(move || {
            wake.call((), NonBlocking);
        })))
    }

    #[napi]
    pub fn key(&self) -> f64 {
        self.0.key() as f64
    }

    #[napi]
    pub fn take(&self) -> Option<Event> {
        self.0.take().map(|event| Event {
            key: event.key as f64,
            name: event.name.into(),
            values: event.values.to_string(),
            data: event.data.map(Buffer::from),
        })
    }

    /// How many events nobody took yet.
    #[napi]
    pub fn waiting(&self) -> u32 {
        self.0.waiting() as u32
    }

    #[napi]
    pub fn answer(&self, id: f64, url: String, token: String) {
        self.0.answer(id as u64, Ok(media::Access { url, token }));
    }

    #[napi]
    pub fn refuse(&self, id: f64, code: Option<String>, message: String) {
        self.0.answer(id as u64, Err(Refusal { code, message }));
    }

    #[napi]
    pub async fn join(
        &self,
        key: f64,
        channel_id: String,
        audio: bool,
        video: bool,
    ) -> Result<Call> {
        let key = key as u64;
        let options = media::JoinOptions {
            key,
            channel_id,
            access: self.0.access(key),
            on_event: self.0.call_events(key),
            listen: Listen { audio, video },
            travel: media::Travel::default(),
        };
        let call = inside(media::Call::join(options)).await?;
        let call = call.map_err(|error| failed(error.code.as_deref(), &error.message))?;
        Ok(Call(call, self.0.clone()))
    }

    #[napi]
    pub fn player(&self, key: f64, call: &Call) -> Playback {
        let events = self.0.player_events(key as u64);
        Playback(media::Playback::player(key as u64, call.0.clone(), events))
    }

    #[napi]
    pub fn broadcast(&self, key: f64) -> Playback {
        let events = self.0.player_events(key as u64);
        Playback(media::Playback::broadcast(key as u64, events))
    }
}

#[napi]
pub struct Call(media::Call, Arc<Host>);

#[napi]
impl Call {
    #[napi(getter)]
    pub fn did(&self) -> String {
        self.0.did()
    }
    #[napi(getter)]
    pub fn is_connected(&self) -> bool {
        self.0.is_connected()
    }
    #[napi(getter)]
    pub fn is_closed(&self) -> bool {
        self.0.is_closed()
    }
    /// JSON.
    #[napi(getter)]
    pub fn members(&self) -> String {
        Value::from_iter(self.0.members().iter().map(member_json)).to_string()
    }
    #[napi(getter)]
    pub fn code(&self) -> Vec<String> {
        self.0.code()
    }
    #[napi(getter)]
    pub fn undecryptable(&self) -> f64 {
        self.0.undecryptable() as f64
    }
    /// JSON.
    #[napi(getter)]
    pub fn stats(&self) -> String {
        self.0.stats().to_json().to_string()
    }
    /// The key of the player or broadcast that this call shows.
    #[napi(getter)]
    pub fn showing(&self) -> Option<f64> {
        self.0.showing().map(|own| own.key() as f64)
    }
    #[napi(getter)]
    pub fn player_state(&self) -> String {
        self.0.player_state().name().into()
    }
    #[napi(getter)]
    pub fn can_pause(&self) -> bool {
        self.0.can_pause()
    }
    #[napi(getter)]
    pub fn can_seek(&self) -> bool {
        self.0.can_seek()
    }

    #[napi]
    pub fn listen(&self, audio: bool, video: bool) {
        self.0.listen(Listen { audio, video });
    }
    /// For tests.
    #[napi]
    pub fn break_off(&self, all: bool) {
        self.0.break_off(all);
    }
    #[napi]
    pub fn leave(&self, reason: String) {
        self.0.leave(&reason);
    }
    #[napi]
    pub async fn leave_and_wait(&self, reason: String) -> Result<()> {
        let call = self.0.clone();
        inside(async move { call.leave_and_wait(&reason).await }).await
    }
    #[napi]
    pub fn pause(&self) -> Result<()> {
        self.0.pause().map_err(refused)
    }
    #[napi]
    pub fn resume(&self) {
        self.0.resume();
    }
    #[napi]
    pub fn seek(&self, position: f64) -> Result<()> {
        self.0.seek(position).map_err(refused)
    }

    /// What happens to it comes under this key.
    #[napi]
    pub async fn publish(
        &self,
        key: f64,
        codec: String,
        name: String,
        width: u32,
        height: u32,
        bitrate: u32,
    ) -> Result<Output> {
        let codec = media::Codec::parse(&codec);
        let codec = codec.ok_or_else(|| invalid("There is no such format"))?;
        let (call, events) = (self.0.clone(), self.1.track_events(key as u64));
        let options = media::TrackOptions {
            name,
            codec,
            width,
            height,
            bitrate,
        };
        let output = inside(async move { call.publish(options, events).await }).await?;
        output.map(Output).map_err(|error| failed(None, &error))
    }
}

#[napi]
pub struct Output(media::Output);

#[napi]
impl Output {
    /// `time` is in milliseconds.
    #[napi]
    pub fn write(&self, data: &[u8], time: f64) {
        let now = std::time::Instant::now();
        if let Some(frame) = media::Frame::new(self.0.codec(), data.to_vec(), time, now) {
            self.0.write(&Arc::new(frame));
        }
    }
    #[napi]
    pub async fn close(&self) -> Result<()> {
        inside(self.0.close()).await
    }
}

/// The bytes of a file that JavaScript reads.
#[napi(js_name = "Feeder")]
pub struct JsFeeder(Arc<Feeder>, std::sync::Mutex<Option<media::Bytes>>);

#[napi]
impl JsFeeder {
    #[napi(constructor)]
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        let (feeder, bytes) = Feeder::new();
        Self(
            Arc::new(feeder),
            std::sync::Mutex::new(Some(Box::new(bytes))),
        )
    }
    #[napi]
    pub async fn feed(&self, data: Buffer) -> bool {
        self.0.feed(data.to_vec()).await
    }
    #[napi]
    pub fn end(&self) {
        self.0.end();
    }
}

#[napi]
pub struct Playback(media::Playback);

#[napi]
impl Playback {
    #[napi(getter)]
    pub fn state(&self) -> String {
        self.0.state().name().into()
    }
    /// The tag of what is on.
    #[napi(getter)]
    pub fn source(&self) -> Option<f64> {
        self.0.source().map(|tag| tag as f64)
    }
    #[napi(getter)]
    pub fn position(&self) -> f64 {
        self.0.position()
    }
    #[napi(getter)]
    pub fn duration(&self) -> Option<f64> {
        self.0.duration()
    }
    #[napi(getter)]
    pub fn is_live(&self) -> bool {
        self.0.is_live()
    }
    #[napi(getter)]
    pub fn can_seek(&self) -> bool {
        self.0.can_seek()
    }
    #[napi(getter)]
    pub fn can_pause(&self) -> bool {
        self.0.can_pause()
    }
    #[napi(getter)]
    pub fn volume(&self) -> f64 {
        self.0.volume()
    }
    /// The keys of the calls that get this.
    #[napi(getter)]
    pub fn calls(&self) -> Vec<f64> {
        self.0
            .calls()
            .iter()
            .map(|call| call.key() as f64)
            .collect()
    }
    #[napi]
    pub fn is_watched(&self, call: Option<&Call>) -> bool {
        self.0.is_watched(call.map(|call| &call.0))
    }
    #[napi]
    pub fn set_volume(&self, volume: f64) -> Result<()> {
        self.0.set_volume(volume).map_err(refused)
    }
    #[napi]
    pub fn pause(&self) -> Result<()> {
        self.0.pause().map_err(refused)
    }
    #[napi]
    pub fn resume(&self) {
        self.0.resume();
    }
    #[napi]
    pub fn seek(&self, position: f64) -> Result<()> {
        self.0.seek(position).map_err(refused)
    }

    /// What is on changes at once, and the promise is for when it starts. Takes
    /// an address, arguments for ffmpeg or a feeder, and the options as JSON.
    #[napi(ts_return_type = "Promise<void>")]
    pub fn play<'env>(
        &self,
        env: &'env napi::Env,
        tag: f64,
        options: String,
        address: Option<String>,
        input: Option<Vec<String>>,
        feeder: Option<&JsFeeder>,
    ) -> Result<napi::bindgen_prelude::PromiseRaw<'env, ()>> {
        let options = serde_json::from_str(&options).map_err(invalid)?;
        let bytes = feeder.and_then(|feeder| feeder.1.lock().ok()?.take());
        let source = match (address, input, bytes) {
            (Some(address), ..) => media::PlaySource::Address(address),
            (_, Some(input), _) => media::PlaySource::Input(input),
            (.., Some(bytes)) => media::PlaySource::Stream(bytes),
            _ => return Err(invalid("There is nothing to play")),
        };
        let started = self.0.play(source, options, tag as u64);
        env.spawn_future(async move { inside(started).await?.map_err(refused) })
    }

    #[napi(ts_return_type = "Promise<void>")]
    pub fn stop<'env>(
        &self,
        env: &'env napi::Env,
    ) -> Result<napi::bindgen_prelude::PromiseRaw<'env, ()>> {
        env.spawn_future(inside(self.0.stop()))
    }

    #[napi]
    pub fn attach(&self, call: &Call) -> Result<()> {
        self.0.attach(&call.0).map_err(refused)
    }

    #[napi(ts_return_type = "Promise<void>")]
    pub fn detach<'env>(
        &self,
        env: &'env napi::Env,
        call: &Call,
    ) -> Result<napi::bindgen_prelude::PromiseRaw<'env, ()>> {
        env.spawn_future(inside(self.0.detach(&call.0)))
    }
}
