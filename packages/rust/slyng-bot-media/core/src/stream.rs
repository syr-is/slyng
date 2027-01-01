//! Tells the viewers what there is to choose from, and sends each the subtitles
//! they asked for. See `specs/streams` in the docs.

use std::collections::{BTreeSet, HashMap};

use serde_json::{json, Value};

use crate::call::{Call, ASK_TOPIC, WANT_TOPIC};

const MANIFEST_TOPIC: &str = "slyng.stream";
const TEXT_TOPIC: &str = "slyng.stream.text";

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

    pub fn forget(&mut self, did: &str) {
        self.wants.remove(did);
        // What was on last says nothing about when someone wants it again.
        let wants = &self.wants;
        self.shown
            .retain(|id, _| wants.values().any(|wanted| wanted == id));
    }
}
