//! The trial for Python. Only translates between Python and the crate.

use std::sync::Arc;

use ::slyng_bot_media as media;
use pyo3::exceptions::PyRuntimeError;
use pyo3::prelude::*;

fn failed(error: impl std::fmt::Display) -> PyErr {
    PyRuntimeError::new_err(error.to_string())
}

#[pyclass(frozen)]
struct Broadcast(Arc<media::Broadcast>);

#[pymethods]
impl Broadcast {
    #[staticmethod]
    fn test_picture(codecs: Vec<String>, bitrate: u32) -> PyResult<Self> {
        let _inside = media::runtime().enter();
        let codecs: Vec<_> = codecs
            .iter()
            .filter_map(|name| media::Codec::parse(name))
            .collect();
        media::Broadcast::test_picture(&codecs, bitrate)
            .map(|b| Self(Arc::new(b)))
            .map_err(failed)
    }
    fn stop(&self) {
        self.0.stop();
    }
}

#[pyclass(frozen)]
struct Call(Arc<media::Call>);

/// Waits without holding Python up. The full version returns an awaitable.
#[pyfunction]
#[pyo3(signature = (url, token, key, key_index, their_key=None, only_tcp=false))]
fn join(
    py: Python<'_>,
    url: String,
    token: String,
    key: Vec<u8>,
    key_index: u8,
    their_key: Option<Vec<u8>>,
    only_tcp: bool,
) -> PyResult<Call> {
    let options = media::JoinOptions {
        url,
        token,
        key,
        key_index,
        their_key,
        only_tcp,
    };
    let call = py.detach(|| media::runtime().block_on(media::Call::join(options)));
    call.map(|call| Call(Arc::new(call))).map_err(failed)
}

#[pymethods]
impl Call {
    fn attach(&self, py: Python<'_>, source: &Broadcast) -> PyResult<()> {
        py.detach(|| media::runtime().block_on(self.0.attach(&source.0)))
            .map_err(failed)
    }
    fn tell(&self, topic: &str, payload: Vec<u8>) {
        self.0.tell(topic, payload);
    }
    /// As JSON.
    fn stats(&self) -> String {
        self.0.stats().to_json().to_string()
    }
    fn leave(&self) {
        self.0.leave();
    }
}

#[pymodule]
fn slyng_bot_media(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_class::<Broadcast>()?;
    m.add_class::<Call>()?;
    m.add_function(wrap_pyfunction!(join, m)?)
}
