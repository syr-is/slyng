//! Tells the viewers what there is to choose from and where it is, sends each
//! the subtitles they asked for, and hears what they press. See `specs/streams`
//! in the docs.

use std::collections::{BTreeSet, HashMap};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::call::{Call, ASK_TOPIC, WANT_TOPIC};

const MANIFEST_TOPIC: &str = "slyng.stream";
const TEXT_TOPIC: &str = "slyng.stream.text";
const STATE_TOPIC: &str = "slyng.stream.state";
/// What one viewer may press in this time. The rest is ignored.
const MOST_PRESSES: u32 = 10;
const PRESSES_IN: Duration = Duration::from_secs(5);

/// A button on the picture that someone pressed.
#[derive(Clone, Debug)]
pub struct Press {
    pub action: &'static str,
    /// Where to, in milliseconds. Only for `seek`.
    pub position: Option<f64>,
}

pub struct StreamSender {
    id: String,
    call: Call,
    /// What the manifest says, without its head.
    offer: Option<Value>,
    subtitles: usize,
    /// Which subtitles each viewer wants.
    wants: HashMap<String, usize>,
    /// What is on now, of those that anyone wants.
    shown: HashMap<usize, String>,
    seq: u64,
    /// Since when, and how often, each viewer pressed something lately.
    presses: HashMap<String, (Instant, u32)>,
}

impl StreamSender {
    pub fn new(call: Call) -> Self {
        let mut random = [0; 12];
        aws_lc_rs::rand::fill(&mut random).expect("the system has random numbers");
        Self {
            id: random.iter().map(|byte| format!("{byte:02x}")).collect(),
            call,
            offer: None,
            subtitles: 0,
            wants: HashMap::new(),
            shown: HashMap::new(),
            seq: 0,
            presses: HashMap::new(),
        }
    }

    /// The server sees it, so it says nothing about what is in the track.
    pub fn track_name(&self, track: &str) -> String {
        format!("stream-{}-{track}", &self.id[..8])
    }

    /// Subtitles are called `s1` and so on, as many as it says.
    pub fn start(&mut self, offer: Value, subtitles: usize) {
        self.offer = Some(offer);
        self.subtitles = subtitles;
        self.send_manifest(None);
    }

    pub fn end(&self) {
        if self.offer.is_some() {
            let end = json!({ "type": "slyng.stream-end/0.1", "stream": self.id });
            self.call.tell(None, MANIFEST_TOPIC, end);
        }
    }

    /// Sends each viewer their subtitles if they changed.
    pub fn show_text(&mut self, text_of: impl Fn(usize) -> String) {
        for subtitles in self.wants.values().copied().collect::<BTreeSet<_>>() {
            let text = text_of(subtitles);
            let shown = self.shown.get(&subtitles).map_or("", |text| text);
            if text == shown {
                continue;
            }
            self.shown.insert(subtitles, text);
            let viewers = self
                .wants
                .iter()
                .filter(|(_, wanted)| **wanted == subtitles);
            let viewers: Vec<_> = viewers.map(|(did, _)| did.clone()).collect();
            for did in viewers {
                self.send_text(&did, subtitles);
            }
        }
    }

    fn send_manifest(&self, to: Option<&str>) {
        let Some(Value::Object(offer)) = &self.offer else {
            return;
        };
        let mut manifest = offer.clone();
        manifest.insert("type".into(), "slyng.stream-manifest/0.1".into());
        manifest.insert("stream".into(), self.id.clone().into());
        manifest.insert("seq".into(), 1.into());
        self.call.tell(to, MANIFEST_TOPIC, manifest.into());
    }

    pub fn has_controls(&self) -> bool {
        self.offer
            .as_ref()
            .is_some_and(|offer| offer["controls"][0].is_string())
    }

    /// Only needed by those who have buttons for it.
    pub fn send_state(
        &mut self,
        to: Option<&str>,
        state: &str,
        position: f64,
        duration: Option<f64>,
    ) {
        if !self.has_controls() {
            return;
        }
        self.seq += 1;
        let message = json!({
            "type": "slyng.stream-state/0.1",
            "stream": self.id,
            "seq": self.seq,
            "state": state,
            "position": position.round(),
            "duration": duration,
        });
        self.call.tell(to, STATE_TOPIC, message);
    }

    /// What they pressed, if it is offered and they don't overdo it.
    pub fn press(&mut self, from: &str, message: &Value) -> Option<Press> {
        if message["type"] != "slyng.stream-control/0.1" || message["stream"] != self.id[..] {
            return None;
        }
        let (action, control) = match message["action"].as_str()? {
            "pause" => ("pause", "pause"),
            "resume" => ("resume", "pause"),
            "seek" => ("seek", "seek"),
            "next" => ("next", "next"),
            "previous" => ("previous", "previous"),
            _ => return None,
        };
        let offered = self.offer.as_ref()?["controls"].as_array()?;
        if !offered.iter().any(|one| one == control) {
            return None;
        }
        let position = match action {
            "seek" => Some(message["position"].as_f64().filter(|to| *to >= 0.0)?),
            _ => None,
        };
        let now = Instant::now();
        let lately = self.presses.entry(from.into()).or_insert((now, 0));
        if now - lately.0 > PRESSES_IN {
            *lately = (now, 0);
        }
        lately.1 += 1;
        (lately.1 <= MOST_PRESSES).then_some(Press { action, position })
    }

    fn send_text(&mut self, did: &str, subtitles: usize) {
        self.seq += 1;
        let text = json!({
            "type": "slyng.stream-text/0.1",
            "stream": self.id,
            "seq": self.seq,
            "subtitles": format!("s{}", subtitles + 1),
            "text": self.shown.get(&subtitles).map_or("", |text| text),
        });
        self.call.tell(Some(did), TEXT_TOPIC, text);
    }

    pub fn receive(&mut self, from: &str, topic: &str, message: Option<&Value>) {
        if topic == ASK_TOPIC {
            return self.send_manifest(Some(from));
        }
        let Some(want) = message.filter(|_| topic == WANT_TOPIC) else {
            return;
        };
        if want["type"] != "slyng.stream-want/0.1" || want["stream"] != self.id[..] {
            return;
        }
        match want.get("subtitles") {
            Some(Value::Null) => self.forget(from),
            Some(Value::String(id)) => {
                let known = (0..self.subtitles).find(|i| *id == format!("s{}", i + 1));
                if let Some(subtitles) = known {
                    self.wants.insert(from.into(), subtitles);
                    self.send_text(from, subtitles);
                }
            }
            _ => {}
        }
    }

    /// They are not in the call anymore.
    pub fn left(&mut self, did: &str) {
        self.presses.remove(did);
        self.forget(did);
    }

    fn forget(&mut self, did: &str) {
        self.wants.remove(did);
        // What was on last says nothing about when someone wants it again.
        let wants = &self.wants;
        self.shown
            .retain(|id, _| wants.values().any(|wanted| wanted == id));
    }
}
