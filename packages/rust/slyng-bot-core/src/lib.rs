//! The core of Slyng's bot libraries. It decides, signs and checks; the library around it sends,
//! waits and brings the time and the randomness along. docs: packages/rust/slyng-bot-core/README.md

pub mod abilities;
pub mod address;
pub mod builders;
pub mod encoding;
pub mod errors;
pub mod grants;
pub mod limits;
pub mod ops;
pub mod proto;
pub mod retry;
pub mod session;
pub mod signing;
pub mod statements;
pub mod time;
pub mod wire;

#[cfg(target_arch = "wasm32")]
mod component;

/// What this was built from: a hash of the sources.
pub const SOURCE_HASH: &str = env!("SLYNG_BOT_CORE_HASH");
