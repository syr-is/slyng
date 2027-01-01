//! Trial for running the calls of `@slyng/bot` in Rust. See DESIGN.md.

mod broadcast;
mod call;
mod frame;
mod keys;
mod mkv;
mod peer;

use std::sync::OnceLock;

pub use broadcast::{Broadcast, Track};
pub use call::{Call, Error, JoinOptions, Stats};
pub use frame::Codec;

/// Calls share these threads, however many there are.
const THREADS: usize = 2;

/// One for the whole process, whether it is a Node or a Python program.
pub fn runtime() -> &'static tokio::runtime::Runtime {
    static RUNTIME: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
    RUNTIME.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(THREADS)
            .thread_name("slyng-media")
            .enable_all()
            .build()
            .expect("threads can be started")
    })
}

/// Processor time of this process so far in seconds, without ffmpeg, and the
/// most memory it has had, in MB.
#[cfg(unix)]
pub fn usage() -> (f64, f64) {
    // SAFETY: `getrusage` fills in all of it.
    let usage = unsafe {
        let mut usage = std::mem::zeroed::<libc::rusage>();
        libc::getrusage(libc::RUSAGE_SELF, &mut usage);
        usage
    };
    let seconds = |time: libc::timeval| time.tv_sec as f64 + time.tv_usec as f64 / 1e6;
    let unit = if cfg!(target_os = "macos") { 1e6 } else { 1e3 };
    (
        seconds(usage.ru_utime) + seconds(usage.ru_stime),
        usage.ru_maxrss as f64 / unit,
    )
}
