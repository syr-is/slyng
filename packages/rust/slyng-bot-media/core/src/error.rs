/// Why something can't be played. The codes are those of `PlayerError` in
/// `@slyng/bot`, and `invalid` for options that make no sense.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlayerError {
    pub code: &'static str,
    pub message: String,
}

impl PlayerError {
    pub(crate) fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl std::fmt::Display for PlayerError {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for PlayerError {}
