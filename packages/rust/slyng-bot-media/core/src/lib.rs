//! Calls and video for Slyng bots. See DESIGN.md.

mod call;
mod exchange;
mod frame;
mod keys;
mod livekit;
mod mkv;
mod peer;
mod relay;
mod stats;
mod vp8;

use std::sync::OnceLock;

pub use call::{
    AskAccess, Call, CallEvent, JoinOptions, MediaFrame, OnEvent, Output, TrackEvents, TrackOptions,
};
pub use exchange::Member;
pub use frame::{Codec, Frame};
pub use livekit::{Access, Listen, Refusal};
pub use peer::Travel;
pub use stats::Stats;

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
