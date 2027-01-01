//! Lets encoded pictures and sound out at the right moment, both by one clock.
//! The clock stands still while something is missing, so they stay together.
//! The same as `playout.ts` of `@slyng/bot`. All times are in milliseconds.

use std::collections::{HashSet, VecDeque};
use std::sync::Arc;

/// Something differs between recordings and live streams.
struct By {
    recorded: f64,
    live: f64,
}

/// So much has to be there before starting, so that it doesn't stop at once.
const HEAD_START: By = By {
    recorded: 300.0,
    live: 1000.0,
};
/// So much is read ahead. Live streams come in bursts of several seconds.
const READ_AHEAD: By = By {
    recorded: 3500.0,
    live: 30_000.0,
};
/// And so much of bare pictures, which are big. What comes after is held back in
/// `gate.rs`, where it is still small.
const BULKY_AHEAD: By = By {
    recorded: 700.0,
    live: 1200.0,
};
/// If one track is this far ahead, the other has a gap: go on without it.
const GAP: f64 = 2500.0;
/// If there is so much of one track and nothing of the other, that one won't come.
const ALONE: f64 = 30_000.0;
/// Older sound than this is of no use anymore.
pub const LATE: f64 = 500.0;
/// Being further behind a live stream than before is fine up to here.
const BEHIND: f64 = 3000.0;
/// Skipping goes in steps of this, for as long as the source has more.
const SKIP: f64 = 500.0;
const TICK: f64 = 50.0;

/// One picture, or 20 ms of sound.
#[derive(Clone, Debug)]
pub struct Item {
    pub data: Arc<Vec<u8>>,
    pub time: f64,
}

struct Track {
    items: VecDeque<Item>,
    /// How long one item is.
    length: f64,
    /// Everything up to here has arrived.
    end: f64,
    done: bool,
}

/// What a live stream leaves out to catch up. Over once we have `jumped` it.
struct Skipped {
    from: f64,
    to: f64,
    jumped: bool,
}

#[derive(Debug, PartialEq)]
pub enum Tick {
    Ended,
    Waiting,
    /// When to come back.
    In(f64),
}

/// An item that is due, of the track with this number.
pub struct Due {
    pub track: usize,
    pub item: Item,
    /// By the clock on the wall. Only goes up.
    pub at: f64,
}

pub struct Playout {
    tracks: Vec<Track>,
    /// The one that takes a lot of memory.
    bulky: Option<usize>,
    live: bool,
    holds: HashSet<&'static str>,
    /// Position `base` was at `started_at`. Not running without the latter.
    base: f64,
    started_at: Option<f64>,
    last_tick: f64,
    stalled_at: Option<f64>,
    /// How much later than at first we play a live stream.
    behind: f64,
    skip: Option<Skipped>,
}

impl Playout {
    /// `start` is where in the source this is. `lengths` has how long one item
    /// of each track is.
    pub fn new(start: f64, live: bool, lengths: &[f64], bulky: Option<usize>) -> Self {
        let track = |length: &f64| Track {
            items: VecDeque::new(),
            length: *length,
            end: start,
            done: false,
        };
        Self {
            tracks: lengths.iter().map(track).collect(),
            bulky,
            live,
            holds: HashSet::new(),
            base: start,
            started_at: None,
            last_tick: 0.0,
            stalled_at: None,
            behind: 0.0,
            skip: None,
        }
    }

    fn by(&self, by: By) -> f64 {
        if self.live {
            by.live
        } else {
            by.recorded
        }
    }

    pub fn running(&self) -> bool {
        self.started_at.is_some()
    }

    /// Waiting for the source, and not because someone wanted it to.
    pub fn starved(&self) -> bool {
        !self.running() && self.holds.is_empty()
    }

    pub fn position(&self, now: f64) -> f64 {
        self.started_at.map_or(self.base, |at| self.base + now - at)
    }

    /// Stand still for as long as there is any reason to.
    pub fn hold(&mut self, reason: &'static str, now: f64) {
        self.stop(self.position(now));
        self.holds.insert(reason);
    }

    pub fn release(&mut self, reason: &str) {
        self.holds.remove(reason);
    }

    /// False if this is left out.
    pub fn push(&mut self, track: usize, item: Item) -> bool {
        let track = &mut self.tracks[track];
        if let Some(skip) = &self.skip {
            if item.time >= skip.from && item.time < skip.to {
                track.end = track.end.max(item.time);
                return false;
            }
        }
        track.end = item.time + track.length;
        track.items.push_back(item);
        true
    }

    /// What has arrived and isn't due yet.
    pub fn queued(&self, track: usize) -> impl Iterator<Item = &Item> {
        self.tracks[track].items.iter()
    }

    /// Nothing more will come.
    pub fn finish(&mut self, track: usize) {
        self.tracks[track].done = true;
    }

    pub fn has_room(&self, track: usize, now: f64) -> bool {
        let own = &self.tracks[track];
        if self
            .skip
            .as_ref()
            .is_some_and(|skip| !skip.jumped && own.end < skip.to)
        {
            return true;
        }
        let ahead = self.ahead(own, now);
        if self.bulky != Some(track) {
            return ahead < self.by(READ_AHEAD);
        }
        if ahead < self.by(BULKY_AHEAD) {
            return true;
        }
        // Both come out of one file, so the other may be further back in it.
        let head_start = self.by(HEAD_START);
        let mut tracks = self.tracks.iter();
        let waiting = tracks.any(|t| self.needs(t) && self.ahead(t, now) < head_start);
        waiting && ahead < GAP + LATE
    }

    /// There is a lot of this track by now, and nothing at all of the bulky one.
    pub fn is_alone(&self, track: usize, now: f64) -> bool {
        let is_empty = |bulky: usize| bulky != track && self.tracks[bulky].items.is_empty();
        self.bulky.is_some_and(is_empty) && self.ahead(&self.tracks[track], now) >= ALONE
    }

    /// How much of a track there is to play.
    fn ahead(&self, track: &Track, now: f64) -> f64 {
        let skipped = match &self.skip {
            Some(skip) if !skip.jumped => (track.end.min(skip.to) - skip.from).max(0.0),
            _ => 0.0,
        };
        track.end - self.position(now) - skipped
    }

    /// Puts what is due into `out`.
    pub fn tick(&mut self, now: f64, out: &mut Vec<Due>) -> Tick {
        if self.tracks.iter().all(|t| t.done && t.items.is_empty()) {
            return Tick::Ended;
        }
        if !self.running() && !self.start(now) {
            return Tick::Waiting;
        }
        // This computer was asleep or busy: go on from where we were.
        let lost = now - self.last_tick - TICK;
        if let (true, Some(at)) = (lost > LATE, &mut self.started_at) {
            *at += lost;
        }
        self.last_tick = now;
        self.catch_up(now);
        self.jump(now);

        let position = self.position(now);
        let offset = self.started_at.unwrap_or(now) - self.base;
        for (track, own) in self.tracks.iter_mut().enumerate() {
            while own.items.front().is_some_and(|item| item.time <= position) {
                let Some(item) = own.items.pop_front() else {
                    break;
                };
                let at = offset + item.time;
                out.push(Due { track, item, at });
            }
        }

        let is_missing = |t: &&Track| self.needs(t) && t.items.is_empty() && t.end <= position;
        let missing = self.tracks.iter().filter(is_missing).map(|t| t.end);
        if let Some(end) = missing.min_by(f64::total_cmp) {
            self.stop(end);
            self.stalled_at = Some(now);
            return Tick::Waiting;
        }
        let firsts = self.tracks.iter().filter_map(|t| t.items.front());
        let next = firsts.map(|item| item.time).fold(f64::INFINITY, f64::min);
        Tick::In((next - position).clamp(1.0, TICK))
    }

    fn needs(&self, track: &Track) -> bool {
        !track.done && !self.tracks.iter().any(|other| other.end - track.end > GAP)
    }

    fn start(&mut self, now: f64) -> bool {
        let head_start = self.by(HEAD_START);
        let mut tracks = self.tracks.iter();
        let is_enough = tracks.all(|t| t.end - self.base >= head_start || !self.needs(t));
        let is_empty = self.tracks.iter().all(|t| t.items.is_empty());
        if !self.holds.is_empty() || !is_enough || is_empty {
            return false;
        }
        if let (Some(at), true) = (self.stalled_at.take(), self.live) {
            self.behind += now - at;
        }
        self.started_at = Some(now);
        self.last_tick = now;
        true
    }

    fn stop(&mut self, at: f64) {
        self.base = at;
        self.started_at = None;
    }

    /// Skip some of what piled up while a live stream stood still. Only while
    /// there is enough to go on with, so not more than the source has.
    fn catch_up(&mut self, now: f64) {
        let ongoing = self.skip.as_ref().filter(|skip| !skip.jumped);
        let ongoing = ongoing.map(|skip| (skip.from, skip.to));
        if self.behind <= if ongoing.is_some() { 0.0 } else { BEHIND } {
            return;
        }
        let going: Vec<_> = self.tracks.iter().filter(|t| !t.done).collect();
        if going.is_empty() || going.iter().any(|t| self.ahead(t, now) < BULKY_AHEAD.live) {
            return;
        }
        // Pictures that are here already have gone to the encoders.
        let pictures = self.bulky.map(|bulky| self.tracks[bulky].end);
        let ends = going.iter().map(|t| t.end).fold(f64::INFINITY, f64::min);
        let start = pictures.unwrap_or(ends);
        let (from, to) = ongoing.unwrap_or((start, start));
        let to = to + SKIP;
        self.skip = Some(Skipped {
            from,
            to,
            jumped: false,
        });
        for track in &mut self.tracks {
            track
                .items
                .retain(|item| item.time < from || item.time >= to);
        }
        self.behind -= SKIP;
    }

    fn jump(&mut self, now: f64) {
        let position = self.position(now);
        let Some(skip) = &mut self.skip else { return };
        if skip.jumped || position < skip.from {
            return;
        }
        skip.jumped = true;
        let to = skip.to;
        for track in &mut self.tracks {
            track.end = track.end.max(to);
        }
        self.base = to;
        self.started_at = Some(self.last_tick);
    }
}

/// Those of `playout.test.ts`.
#[cfg(test)]
mod tests {
    use super::*;

    const VIDEO: usize = 0;
    const AUDIO: usize = 1;
    const BOTH: [usize; 2] = [VIDEO, AUDIO];

    struct SetUp {
        clock: f64,
        playout: Playout,
        /// Track, time, at, clock.
        sent: Vec<(usize, f64, f64, f64)>,
        at: [f64; 2],
    }

    fn item(time: f64) -> Item {
        let data = Arc::new(vec![0]);
        Item { data, time }
    }

    impl SetUp {
        fn new(live: bool) -> Self {
            Self {
                clock: 5000.0,
                playout: Playout::new(0.0, live, &[50.0, 50.0], Some(VIDEO)),
                sent: Vec::new(),
                at: [0.0; 2],
            }
        }
        fn fill(&mut self, tracks: &[usize], from: i32, to: i32) {
            for time in (from..to).step_by(50) {
                for track in tracks {
                    self.playout.push(*track, item(time.into()));
                }
            }
        }
        /// The way the player does it: not more than there is room for.
        fn read(&mut self, to: f64) {
            for track in BOTH {
                while self.at[track] < to && self.playout.has_room(track, self.clock) {
                    self.playout.push(track, item(self.at[track]));
                    self.at[track] += 50.0;
                }
            }
        }
        fn tick(&mut self) -> Tick {
            let mut out = Vec::new();
            let tick = self.playout.tick(self.clock, &mut out);
            let clock = self.clock;
            let sent = out
                .into_iter()
                .map(|due| (due.track, due.item.time, due.at, clock));
            self.sent.extend(sent);
            tick
        }
        fn run_while(&mut self, ms: f64, mut meanwhile: impl FnMut(&mut Self)) -> Tick {
            let mut last = self.tick();
            let end = self.clock + ms;
            while self.clock < end {
                self.clock += 10.0;
                meanwhile(self);
                last = self.tick();
            }
            last
        }
        fn run(&mut self, ms: f64) -> Tick {
            self.run_while(ms, |_| {})
        }
        fn position(&self) -> f64 {
            self.playout.position(self.clock)
        }
        fn count(&self, track: usize) -> i32 {
            self.sent.iter().filter(|sent| sent.0 == track).count() as i32
        }
    }

    #[test]
    fn waits_for_both_tracks_then_sends_each_frame_when_it_is_due() {
        let mut it = SetUp::new(false);
        it.fill(&[VIDEO], 0, 1000);
        assert_eq!(it.run(100.0), Tick::Waiting);
        it.fill(&[AUDIO], 0, 1000);
        it.run(500.0);
        assert_eq!(it.position(), 500.0);
        assert_eq!(it.sent.len(), 22);
        assert!(it
            .sent
            .iter()
            .all(|(_, _, at, clock)| (at - clock).abs() <= 10.0));
    }

    #[test]
    fn stands_still_while_paused_and_goes_on_in_step_with_the_clock() {
        let mut it = SetUp::new(false);
        it.fill(&BOTH, 0, 3000);
        it.run(500.0);
        it.playout.hold("paused", it.clock);
        assert_eq!(it.run(60_000.0), Tick::Waiting);
        assert_eq!(it.position(), 500.0);
        it.playout.release("paused");
        it.run(100.0);
        assert_eq!(it.position(), 600.0);
        let (_, _, at, clock) = it.sent.last().unwrap();
        assert!((at - clock).abs() <= 10.0);
    }

    #[test]
    fn stops_both_when_one_runs_dry_and_picks_up_where_that_was() {
        let mut it = SetUp::new(false);
        it.fill(&[VIDEO], 0, 1000);
        it.fill(&[AUDIO], 0, 3000);
        assert_eq!(it.run(2000.0), Tick::Waiting);
        assert_eq!(it.position(), 1000.0);
        assert!(it.count(AUDIO) - it.count(VIDEO) <= 1);
        it.fill(&[VIDEO], 1000, 3000);
        it.run(500.0);
        assert_eq!(it.position(), 1500.0);
        assert_eq!(it.count(AUDIO), it.count(VIDEO));
    }

    #[test]
    fn goes_on_without_a_track_that_has_a_gap_or_is_over() {
        let mut it = SetUp::new(false);
        it.fill(&[VIDEO], 0, 1000);
        it.fill(&[AUDIO], 0, 5000);
        assert_ne!(it.run(2000.0), Tick::Waiting);
        it.playout.finish(VIDEO);
        it.playout.finish(AUDIO);
        assert_eq!(it.run(4000.0), Tick::Ended);
    }

    #[test]
    fn goes_on_from_where_it_was_after_the_computer_slept() {
        let mut it = SetUp::new(false);
        it.fill(&BOTH, 0, 3000);
        it.run(500.0);
        it.clock += 60_000.0;
        it.run(100.0);
        assert!(it.position() < 700.0);
    }

    #[test]
    fn gets_back_near_live_after_a_stall_in_one_jump_and_with_both_tracks() {
        let mut it = SetUp::new(true);
        it.read(4000.0);
        it.run_while(4100.0, |it| it.read(4000.0));
        // Ten seconds of nothing, then all of it at once.
        assert_eq!(it.run(10_000.0), Tick::Waiting);
        let mut there = 16_000.0;
        it.run_while(4000.0, |it| {
            there += 10.0;
            it.read(there);
        });
        assert!(there - it.position() < 3000.0);
        let of = |track| {
            it.sent
                .iter()
                .filter(move |sent| sent.0 == track)
                .collect::<Vec<_>>()
        };
        for track in BOTH {
            let sent = of(track);
            let jumps = sent.windows(2).filter(|two| two[1].1 - two[0].1 > 50.0);
            assert_eq!(jumps.count(), 1);
            assert!(sent.windows(2).all(|two| two[1].2 >= two[0].2));
        }
        assert_eq!(of(VIDEO).last().unwrap().1, of(AUDIO).last().unwrap().1);
    }

    #[test]
    fn does_not_skip_what_the_source_does_not_have_yet() {
        let mut it = SetUp::new(true);
        it.read(4000.0);
        it.run_while(4100.0, |it| it.read(4000.0));
        it.run(10_000.0);
        // It goes on from where it was, and never has more than a second.
        let mut there = 5000.0;
        it.run_while(5000.0, |it| {
            there += 10.0;
            it.read(there);
        });
        assert!((7500.0..9600.0).contains(&it.position()));
    }

    #[test]
    fn reads_one_track_further_when_the_other_is_late_in_the_file() {
        let mut it = SetUp::new(false);
        it.fill(&[VIDEO], 0, 1000);
        assert!(it.playout.has_room(VIDEO, it.clock));
        it.fill(&[AUDIO], 0, 400);
        assert!(!it.playout.has_room(VIDEO, it.clock));
        assert!(it.playout.has_room(AUDIO, it.clock));
    }

    #[test]
    fn does_not_skip_anything_of_a_recording() {
        let mut it = SetUp::new(false);
        it.fill(&BOTH, 0, 1000);
        it.run(11_000.0);
        it.fill(&BOTH, 1000, 12_000);
        it.run(100.0);
        assert!(it.position() < 1200.0);
    }
}
