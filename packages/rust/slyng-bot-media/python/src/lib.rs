//! The crate for Python. Only translates between Python and Rust: what the
//! classes are like is up to `slyng/voice.py` in `slyng-bot`, which has to be of
//! the same version as this.
//!
//! Python is never called from here while a lock is held, or whoever holds
//! Python's own lock could wait for ours forever.

use std::future::Future;
use std::sync::{mpsc, Arc, Mutex};

use media::host::{member_json, Feeder, Host};
use media::{Listen, PlayerError, Refusal};
use pyo3::exceptions::{PyRuntimeError, PyValueError};
use pyo3::prelude::*;
use pyo3::types::PyBytes;
use serde_json::{json, Value};

/// `voice.py` makes the right error from this.
fn failed(code: Option<&str>, message: &str) -> PyErr {
    PyRuntimeError::new_err(json!({ "code": code, "message": message }).to_string())
}

fn refused(error: PlayerError) -> PyErr {
    failed(Some(error.code), &error.message)
}

enum Made {
    Nothing,
    Call(media::Call),
    Output(media::Output),
    Json(Value),
    Bool(bool),
}

/// Something that takes a while. An event called `done` says when to `take()` it.
#[pyclass(frozen)]
struct Pending(Slot);
type Slot = Arc<Mutex<Option<Result<Made, Problem>>>>;

#[pymethods]
impl Pending {
    fn take(&self, py: Python<'_>) -> PyResult<Py<PyAny>> {
        let made = self.0.lock().unwrap().take();
        let made = made.ok_or_else(|| PyRuntimeError::new_err("It isn't done"))?;
        Ok(
            match made.map_err(|(code, message)| failed(code.as_deref(), &message))? {
                Made::Nothing => py.None(),
                Made::Call(call) => Call(call).into_pyobject(py)?.into_any().unbind(),
                Made::Output(output) => Output(output).into_pyobject(py)?.into_any().unbind(),
                Made::Json(value) => value.to_string().into_pyobject(py)?.into_any().unbind(),
                Made::Bool(value) => value.into_pyobject(py)?.to_owned().into_any().unbind(),
            },
        )
    }
}

#[pyclass(name = "Host", frozen)]
struct PyHost(Arc<Host>);

type Problem = (Option<String>, String);

impl PyHost {
    fn later(
        &self,
        key: u64,
        work: impl Future<Output = Result<Made, Problem>> + Send + 'static,
    ) -> Pending {
        let (slot, host) = (Slot::default(), self.0.clone());
        let place = slot.clone();
        media::runtime().spawn(async move {
            let made = work.await;
            *place.lock().unwrap() = Some(made);
            host.done(key);
        });
        Pending(slot)
    }
}

fn problem(error: PlayerError) -> Problem {
    (Some(error.code.into()), error.message)
}

#[pymethods]
impl PyHost {
    /// `wake` is called on a thread of its own when something happened.
    #[new]
    fn new(wake: Py<PyAny>) -> Self {
        let (tell, told) = mpsc::channel::<()>();
        std::thread::spawn(move || {
            while told.recv().is_ok() {
                // Nobody is there anymore once Python is on its way out.
                let called = Python::try_attach(|py| wake.call0(py).is_ok());
                if called.is_none() {
                    // Letting go of it needs Python too.
                    std::mem::forget(wake);
                    return;
                }
            }
            if Python::try_attach(|_| ()).is_none() {
                std::mem::forget(wake);
            }
        });
        Self(Host::new(move || {
            let _ = tell.send(());
        }))
    }

    fn key(&self) -> u64 {
        self.0.key()
    }

    /// Key, name, values as JSON, and bytes.
    #[allow(clippy::type_complexity)]
    fn take<'py>(
        &self,
        py: Python<'py>,
    ) -> Option<(u64, &'static str, String, Option<Bound<'py, PyBytes>>)> {
        let event = self.0.take()?;
        let data = event.data.map(|data| PyBytes::new(py, &data));
        Some((event.key, event.name, event.values.to_string(), data))
    }

    /// How many events nobody took yet.
    fn waiting(&self) -> usize {
        self.0.waiting()
    }

    fn answer(&self, id: u64, url: String, token: String) {
        self.0.answer(id, Ok(media::Access { url, token }));
    }
    fn refuse(&self, id: u64, code: Option<String>, message: String) {
        self.0.answer(id, Err(Refusal { code, message }));
    }

    fn join(&self, done: u64, key: u64, channel_id: String, audio: bool, video: bool) -> Pending {
        let options = media::JoinOptions {
            key,
            channel_id,
            access: self.0.access(key),
            on_event: self.0.call_events(key),
            listen: Listen { audio, video },
            travel: media::Travel::default(),
        };
        self.later(done, async move {
            let call = media::Call::join(options).await;
            call.map(Made::Call)
                .map_err(|error| (error.code, error.message))
        })
    }

    fn player(&self, key: u64, call: &Call) -> Playback {
        let events = self.0.player_events(key);
        Playback(media::Playback::player(key, call.0.clone(), events))
    }
    fn broadcast(&self, key: u64) -> Playback {
        Playback(media::Playback::broadcast(key, self.0.player_events(key)))
    }

    /// What happens to it comes under `key`.
    #[allow(clippy::too_many_arguments)]
    fn publish(
        &self,
        done: u64,
        call: &Call,
        key: u64,
        codec: &str,
        name: String,
        width: u32,
        height: u32,
        bitrate: u32,
    ) -> PyResult<Pending> {
        let codec = media::Codec::parse(codec);
        let codec = codec.ok_or_else(|| PyValueError::new_err("There is no such format"))?;
        let (call, events) = (call.0.clone(), self.0.track_events(key));
        let options = media::TrackOptions {
            name,
            codec,
            width,
            height,
            bitrate,
        };
        Ok(self.later(done, async move {
            let output = call.publish(options, events).await;
            output.map(Made::Output).map_err(|error| (None, error))
        }))
    }

    fn close(&self, done: u64, output: &Output) -> Pending {
        let closing = output.0.close();
        self.later(done, async move {
            closing.await;
            Ok(Made::Nothing)
        })
    }

    fn leave_and_wait(&self, done: u64, call: &Call, reason: String) -> Pending {
        let call = call.0.clone();
        self.later(done, async move {
            call.leave_and_wait(&reason).await;
            Ok(Made::Nothing)
        })
    }

    /// What is on changes at once, and it is done when it starts. Takes an
    /// address, arguments for ffmpeg or a feeder, and the options as JSON.
    #[allow(clippy::too_many_arguments)]
    fn play(
        &self,
        done: u64,
        playback: &Playback,
        tag: u64,
        options: &str,
        address: Option<String>,
        input: Option<Vec<String>>,
        feeder: Option<&PyFeeder>,
    ) -> PyResult<Pending> {
        let options = serde_json::from_str(options);
        let options = options.map_err(|error| PyValueError::new_err(error.to_string()))?;
        let bytes = feeder.and_then(|feeder| feeder.1.lock().ok()?.take());
        let source = match (address, input, bytes) {
            (Some(address), ..) => media::PlaySource::Address(address),
            (_, Some(input), _) => media::PlaySource::Input(input),
            (.., Some(bytes)) => media::PlaySource::Stream(bytes),
            _ => return Err(PyValueError::new_err("There is nothing to play")),
        };
        let started = playback.0.play(source, options, tag);
        Ok(self.later(done, async move {
            started.await.map(|()| Made::Nothing).map_err(problem)
        }))
    }

    fn stop(&self, done: u64, playback: &Playback) -> Pending {
        let stopping = playback.0.stop();
        self.later(done, async move {
            stopping.await;
            Ok(Made::Nothing)
        })
    }

    fn detach(&self, done: u64, playback: &Playback, call: &Call) -> Pending {
        let leaving = playback.0.detach(&call.0);
        self.later(done, async move {
            leaving.await;
            Ok(Made::Nothing)
        })
    }

    fn feed(&self, done: u64, feeder: &PyFeeder, data: Vec<u8>) -> Pending {
        let feeder = feeder.0.clone();
        self.later(done, async move { Ok(Made::Bool(feeder.feed(data).await)) })
    }

    #[pyo3(signature = (done, source, allow_files, allow_local, user_agent, ffmpeg))]
    fn probe(
        &self,
        done: u64,
        source: String,
        allow_files: bool,
        allow_local: bool,
        user_agent: Option<String>,
        ffmpeg: Option<String>,
    ) -> Pending {
        let options = media::SourceOptions {
            allow_files,
            allow_local,
            user_agent,
            ffmpeg,
        };
        self.later(done, async move {
            let found = media::probe(source, &options).await;
            found.map(Made::Json).map_err(problem)
        })
    }
}

#[pyclass(frozen)]
struct Call(media::Call);

#[pymethods]
impl Call {
    #[getter]
    fn did(&self) -> String {
        self.0.did()
    }
    #[getter]
    fn is_connected(&self) -> bool {
        self.0.is_connected()
    }
    #[getter]
    fn is_closed(&self) -> bool {
        self.0.is_closed()
    }
    /// JSON.
    #[getter]
    fn members(&self) -> String {
        Value::from_iter(self.0.members().iter().map(member_json)).to_string()
    }
    #[getter]
    fn code(&self) -> Vec<String> {
        self.0.code()
    }
    #[getter]
    fn undecryptable(&self) -> u64 {
        self.0.undecryptable()
    }
    /// JSON.
    #[getter]
    fn stats(&self) -> String {
        self.0.stats().to_json().to_string()
    }
    /// The key of the player or broadcast that this call shows.
    #[getter]
    fn showing(&self) -> Option<u64> {
        self.0.showing().map(|own| own.key())
    }
    #[getter]
    fn player_state(&self) -> &'static str {
        self.0.player_state().name()
    }
    #[getter]
    fn can_pause(&self) -> bool {
        self.0.can_pause()
    }
    #[getter]
    fn can_seek(&self) -> bool {
        self.0.can_seek()
    }
    fn listen(&self, audio: bool, video: bool) {
        self.0.listen(Listen { audio, video });
    }
    fn leave(&self, reason: &str) {
        self.0.leave(reason);
    }
    /// For tests.
    fn break_off(&self, all: bool) {
        self.0.break_off(all);
    }
    fn pause(&self) -> PyResult<()> {
        self.0.pause().map_err(refused)
    }
    fn resume(&self) {
        self.0.resume();
    }
    fn seek(&self, position: f64) -> PyResult<()> {
        self.0.seek(position).map_err(refused)
    }
}

#[pyclass(frozen)]
struct Output(media::Output);

#[pymethods]
impl Output {
    /// `time` is in milliseconds.
    fn write(&self, data: Vec<u8>, time: f64) {
        let now = std::time::Instant::now();
        if let Some(frame) = media::Frame::new(self.0.codec(), data, time, now) {
            self.0.write(&Arc::new(frame));
        }
    }
}

/// The bytes of a file that Python reads.
#[pyclass(name = "Feeder", frozen)]
struct PyFeeder(Arc<Feeder>, Mutex<Option<media::Bytes>>);

#[pymethods]
impl PyFeeder {
    #[new]
    fn new() -> Self {
        let (feeder, bytes) = Feeder::new();
        Self(Arc::new(feeder), Mutex::new(Some(Box::new(bytes))))
    }
    fn end(&self) {
        self.0.end();
    }
}

#[pyclass(frozen)]
struct Playback(media::Playback);

#[pymethods]
impl Playback {
    #[getter]
    fn state(&self) -> &'static str {
        self.0.state().name()
    }
    /// The tag of what is on.
    #[getter]
    fn source(&self) -> Option<u64> {
        self.0.source()
    }
    #[getter]
    fn position(&self) -> f64 {
        self.0.position()
    }
    #[getter]
    fn duration(&self) -> Option<f64> {
        self.0.duration()
    }
    #[getter]
    fn is_live(&self) -> bool {
        self.0.is_live()
    }
    #[getter]
    fn can_seek(&self) -> bool {
        self.0.can_seek()
    }
    #[getter]
    fn can_pause(&self) -> bool {
        self.0.can_pause()
    }
    #[getter]
    fn volume(&self) -> f64 {
        self.0.volume()
    }
    /// The keys of the calls that get this.
    #[getter]
    fn calls(&self) -> Vec<u64> {
        self.0.calls().iter().map(media::Call::key).collect()
    }
    #[pyo3(signature = (call=None))]
    fn is_watched(&self, call: Option<&Call>) -> bool {
        self.0.is_watched(call.map(|call| &call.0))
    }
    fn set_volume(&self, volume: f64) -> PyResult<()> {
        self.0.set_volume(volume).map_err(refused)
    }
    fn pause(&self) -> PyResult<()> {
        self.0.pause().map_err(refused)
    }
    fn resume(&self) {
        self.0.resume();
    }
    fn seek(&self, position: f64) -> PyResult<()> {
        self.0.seek(position).map_err(refused)
    }
    fn attach(&self, call: &Call) -> PyResult<()> {
        self.0.attach(&call.0).map_err(refused)
    }
}

/// Turns someone's Opus packets into samples. Each track needs its own.
#[pyclass(name = "Decoder")]
struct PyDecoder(media::SoundDecoder);

#[pymethods]
impl PyDecoder {
    #[new]
    fn new() -> PyResult<Self> {
        let decoder = media::SoundDecoder::new();
        decoder
            .map(Self)
            .ok_or_else(|| PyRuntimeError::new_err("There is no memory for it"))
    }
    /// 16 bit samples, or None if the packet makes no sense.
    fn decode<'py>(&mut self, py: Python<'py>, packet: &[u8]) -> Option<Bound<'py, PyBytes>> {
        let samples = self.0.decode(packet)?;
        let bytes: Vec<u8> = samples
            .iter()
            .flat_map(|sample| sample.to_le_bytes())
            .collect();
        Some(PyBytes::new(py, &bytes))
    }
}

#[pymodule]
fn slyng_bot_media(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add("VERSION", env!("CARGO_PKG_VERSION"))?;
    m.add_class::<PyHost>()?;
    m.add_class::<Pending>()?;
    m.add_class::<Call>()?;
    m.add_class::<Output>()?;
    m.add_class::<PyFeeder>()?;
    m.add_class::<Playback>()?;
    m.add_class::<PyDecoder>()
}
