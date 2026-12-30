//! Exports and imports accounts, so that the chat server never has to.
//!
//! Jobs are rows of the `transfer` table, which the API adds and reads. A job
//! belongs to one worker for as long as that worker keeps renewing its claim, so
//! any number can run, and one that dies loses its job to another.
//!
//! Signing an export takes the owner's password, which never comes here: the
//! archive is made with room for the signature, and the API adds it when the
//! file is downloaded.

mod bundle;
mod db;
mod export;
mod grpc;
mod import;
mod storage;
#[cfg(test)]
mod tests;

use anyhow::Result;
use db::Db;
use grpc::{News, Status};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
        Arc,
    },
    time::Duration,
};
use storage::Storage;
use tokio::{
    runtime::Handle,
    sync::Semaphore,
    task::{JoinError, JoinHandle, JoinSet},
    time::{timeout, Instant, MissedTickBehavior},
};
use tracing::{error, info, warn};

const ATTEMPTS: u32 = 3;
/// How often to look for work when nobody says there is some.
const POLL: Duration = Duration::from_secs(5);
const RENEW: Duration = Duration::from_secs(10);
const OUR_FAULT: &str = "Something went wrong on the server. Try again later.";

pub fn env(name: &str, default: &str) -> String {
    match std::env::var(name) {
        Ok(v) if !v.is_empty() => v,
        _ => default.to_owned(),
    }
}

/// Something wrong with the file itself, in words for its owner. Trying again won't help.
#[derive(Debug)]
pub struct Refused(pub String);
impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for Refused {}
pub fn refuse<T>(why: impl Into<String>) -> Result<T> {
    Err(Refused(why.into()).into())
}

#[derive(Deserialize)]
pub struct Transfer {
    pub local_id: String,
    pub kind: Kind,
    /// Missing until a file brought to a new server has an account here.
    pub did: Option<String>,
    pub key: String,
    pub attempts: u32,
    /// Only on an account being moved here.
    pub token_hash: Option<String>,
}

#[derive(Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Export,
    Import,
}

/// How far a job is, in bytes or what stands in for them.
#[derive(Default)]
struct Work {
    expected: AtomicU64,
    done: AtomicU64,
    stop: AtomicBool,
}

/// What a running job needs. Jobs run on a thread of their own and wait there.
pub struct Job {
    pub db: Db,
    pub storage: Storage,
    pub transfer: Transfer,
    pub worker: String,
    pub max_bytes: u64,
    rt: Handle,
    work: Arc<Work>,
}

impl Job {
    pub fn wait<F: std::future::Future>(&self, f: F) -> F::Output {
        self.rt.block_on(f)
    }
    /// The best guess so far of all the work there is.
    pub fn expect(&self, bytes: u64) {
        self.work.expected.store(bytes, Relaxed);
    }
    /// Count work done. Fails once the job isn't ours any more.
    pub fn advance(&self, n: usize) -> Result<()> {
        self.work.done.fetch_add(n as u64, Relaxed);
        anyhow::ensure!(!self.work.stop.load(Relaxed), "stopped");
        Ok(())
    }
}

/// Guesses the time left from the last half minute, since a job's steps differ in speed.
#[derive(Default)]
struct Pace(VecDeque<(Instant, u64)>);

impl Pace {
    fn eta(&mut self, now: Instant, done: u64, expected: u64) -> Option<u32> {
        self.0.push_back((now, done));
        if self.0.len() > 30 {
            self.0.pop_front();
        }
        let (then, before) = self.0[0];
        let (time, bytes) = ((now - then).as_secs_f64(), (done - before) as f64);
        if time < 2.5 || bytes == 0.0 || done >= expected {
            return None;
        }
        Some(((expected - done) as f64 * time / bytes).ceil() as u32)
    }
}

/// Waiting jobs, and those of workers that stopped renewing their claim.
const DUE: &str = "((status = 'queued' AND (retry_at IS NONE OR retry_at < time::now()))
    OR (status = 'working' AND lease_until < time::now()))";

fn claim() -> String {
    format!(
        "LET $next = (SELECT id, queued_at FROM transfer WHERE {DUE} ORDER BY queued_at LIMIT 1)[0].id;
         LET $mine = IF $next {{
            (UPDATE $next SET status = 'working', worker = $worker, progress = 0, eta_seconds = NONE,
                retry_at = NONE, lease_until = time::now() + 1m, attempts = (attempts OR 0) + 1,
                updated_at = time::now()
            WHERE {DUE})
         }} ELSE {{ [] }};
         RETURN {{ found: !!$next, job: (SELECT *, record::id(id) AS local_id OMIT id FROM $mine)[0] }};"
    )
}

/// Every change to a job names its worker, so a late one can't undo another's.
/// `active` stops blocking the person's next job once this one is over.
const FINISH: &str = "
    BEGIN;
    UPDATE transfer MERGE $changes WHERE id = type::thing('transfer', $id) AND worker = $worker;
    UPDATE transfer SET worker = NONE, lease_until = NONE, eta_seconds = NONE, updated_at = time::now(),
        progress = IF status = 'queued' { 0 } ELSE { 100 },
        retry_at = IF $delay { time::now() + duration::from::secs($delay) } ELSE { NONE },
        active = IF status = 'queued' { active } ELSE { <string> record::id(id) },
        expires_at = IF status = 'queued' { NONE } ELSE IF status = 'checked' { time::now() + 1h } ELSE { time::now() + 1d }
        WHERE id = type::thing('transfer', $id) AND worker = $worker;
    COMMIT;";

#[derive(Clone)]
struct Worker {
    db: Db,
    storage: Storage,
    news: News,
    max_bytes: u64,
    stopping: Arc<AtomicBool>,
}

impl Worker {
    fn from_env() -> Result<Self> {
        Ok(Self {
            db: Db::from_env()?,
            storage: Storage::from_env()?,
            news: News::new(),
            max_bytes: env("ACCOUNT_FILE_MAX_BYTES", "2147483648").parse()?,
            stopping: Arc::default(),
        })
    }

    /// Take jobs as long as there is room, then wait for more.
    async fn work(&self, at_once: usize) {
        let room = Arc::new(Semaphore::new(at_once));
        let mut running = JoinSet::new();
        loop {
            let place = room.clone().acquire_owned().await.expect("never closed");
            if self.stopping.load(Relaxed) {
                break;
            }
            while running.try_join_next().is_some() {}
            match self.claim().await {
                Ok(Claim::Job(worker, transfer)) => {
                    let this = self.clone();
                    running.spawn(async move {
                        this.run(worker, *transfer).await;
                        drop(place);
                    });
                    continue;
                }
                Ok(Claim::Taken) => continue,
                Ok(Claim::Nothing) => {}
                Err(e) => warn!("Couldn't look for work: {e:#}"),
            }
            let _ = timeout(POLL, self.news.wake.notified()).await;
        }
        running.join_all().await;
    }

    async fn claim(&self) -> Result<Claim> {
        // A name per job, so a claim that outlives its answer is not mistaken for this one.
        let worker = hex::encode(rand::random::<[u8; 8]>());
        let reply = self
            .db
            .query(&claim(), json!({ "worker": worker }))
            .await?
            .pop()
            .unwrap_or_default();
        if reply["job"].is_object() {
            let transfer = serde_json::from_value(reply["job"].clone())?;
            return Ok(Claim::Job(worker, Box::new(transfer)));
        }
        Ok(match reply["found"].as_bool() {
            Some(true) => Claim::Taken,
            _ => Claim::Nothing,
        })
    }

    async fn run(&self, worker: String, transfer: Transfer) {
        let (id, kind, attempts) = (transfer.local_id.clone(), transfer.kind, transfer.attempts);
        info!("{kind:?} {id} started, attempt {attempts}");
        let work = Arc::new(Work::default());
        let job = Job {
            db: self.db.clone(),
            storage: self.storage.clone(),
            transfer,
            worker: worker.clone(),
            max_bytes: self.max_bytes,
            rt: Handle::current(),
            work: work.clone(),
        };
        let running = tokio::task::spawn_blocking(move || match kind {
            // The last worker to try died of it.
            _ if attempts > ATTEMPTS => refuse(OUR_FAULT),
            Kind::Export => export::run(&job),
            Kind::Import => import::run(&job),
        });
        let result = self.watch(running, &id, &worker, &work).await;

        if work.stop.load(Relaxed) && !self.stopping.load(Relaxed) && !matches!(result, Ok(Ok(_))) {
            return;
        }

        let (changes, delay) = match result {
            Ok(Ok(changes)) => (changes, 0),
            // Being shut down is not the job's fault.
            Ok(Err(e)) if !e.is::<Refused>() && self.stopping.load(Relaxed) => {
                (json!({ "status": "queued", "attempts": attempts - 1 }), 0)
            }
            Ok(Err(e)) if e.is::<Refused>() => {
                info!("{kind:?} {id} refused: {e}");
                (json!({ "status": "failed", "error": e.to_string() }), 0)
            }
            failed => {
                match failed {
                    Ok(Err(e)) => error!("{kind:?} {id} failed: {e:#}"),
                    _ => error!("{kind:?} {id} crashed"),
                }
                if attempts >= ATTEMPTS {
                    (json!({ "status": "failed", "error": OUR_FAULT }), 0)
                } else {
                    (json!({ "status": "queued" }), 15 * attempts)
                }
            }
        };
        if let Err(e) = self.finish(&id, &worker, kind, changes, delay).await {
            // The claim runs out and the job is done again.
            error!("{id}: couldn't save the result: {e:#}");
        }
        self.news.report(&id, Status::Settled, 100, None);
    }

    /// Renew the claim and tell how it's going until the job ends.
    async fn watch(
        &self,
        mut running: JoinHandle<Result<Value>>,
        id: &str,
        worker: &str,
        work: &Work,
    ) -> Result<Result<Value>, JoinError> {
        let mut tick = tokio::time::interval(Duration::from_secs(1));
        tick.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let mut renewed = Instant::now();
        let mut tried = renewed;
        let mut pace = Pace::default();
        loop {
            tokio::select! {
                result = &mut running => return result,
                _ = tick.tick() => {}
            }
            if self.stopping.load(Relaxed) {
                work.stop.store(true, Relaxed);
            }
            let (done, expected) = (work.done.load(Relaxed), work.expected.load(Relaxed));
            let progress = (done * 100).checked_div(expected).unwrap_or(0).min(99) as u32;
            let eta = pace.eta(Instant::now(), done, expected);
            self.news.report(id, Status::Working, progress, eta);
            if tried.elapsed() < RENEW {
                continue;
            }
            tried = Instant::now();
            let renewal = self.db.query(
                "UPDATE transfer SET lease_until = time::now() + 1m, progress = $progress,
                    eta_seconds = $eta, updated_at = time::now()
                 WHERE id = type::thing('transfer', $id) AND worker = $worker",
                json!({ "id": id, "worker": worker, "progress": progress, "eta": eta }),
            );
            match timeout(RENEW, renewal).await {
                Ok(Ok(rows)) if rows[0][0].is_null() => {
                    info!("{id} was cancelled or taken over");
                    work.stop.store(true, Relaxed);
                }
                Ok(Ok(_)) => renewed = tried,
                // Someone else may have the job by now.
                _ if renewed.elapsed() > Duration::from_secs(40) => work.stop.store(true, Relaxed),
                _ => warn!("{id}: couldn't renew the claim"),
            }
        }
    }

    async fn finish(
        &self,
        id: &str,
        worker: &str,
        kind: Kind,
        changes: Value,
        delay: u32,
    ) -> Result<()> {
        info!("{kind:?} {id}: {}", changes["status"]);
        let vars = json!({ "id": id, "worker": worker, "changes": changes, "delay": delay });
        self.db.insist(FINISH, vars).await?;
        let rows = self
            .db
            .rows(
                "SELECT key, status FROM transfer WHERE id = type::thing('transfer', $id)",
                json!({ "id": id }),
            )
            .await?;
        let row = rows.first().unwrap_or(&Value::Null);
        let unneeded = match kind {
            Kind::Import if row["status"] == "done" || row["status"] == "failed" => &row["key"],
            // Cancelled or taken over just before the end: nobody knows of this file.
            Kind::Export if row["key"] != changes["key"] => &changes["key"],
            _ => &Value::Null,
        };
        match unneeded.as_str() {
            Some(key) => self.storage.delete(key).await,
            None => Ok(()),
        }
    }
}

enum Claim {
    Job(String, Box<Transfer>),
    /// There was one, but another worker was faster.
    Taken,
    Nothing,
}

/// Files nobody came back for, and rows that only told someone a result.
async fn sweep(db: &Db, storage: &Storage) -> Result<()> {
    let old = "expires_at < time::now() AND status NOT IN ['queued', 'working']";
    let rows = db
        .rows(
            &format!("SELECT key, record::id(id) AS local_id FROM transfer WHERE {old}"),
            json!({}),
        )
        .await?;
    for row in rows {
        if let Err(e) = storage
            .delete(row["key"].as_str().unwrap_or_default())
            .await
        {
            warn!("Couldn't delete the file of {}: {e:#}", row["local_id"]);
            continue;
        }
        db.query(
            &format!("DELETE transfer WHERE id = type::thing('transfer', $id) AND {old}"),
            json!({ "id": row["local_id"] }),
        )
        .await?;
    }
    Ok(())
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt().with_target(false).init();
    let worker = Worker::from_env()?;
    let at_once: usize = match std::env::var("WORKER_JOBS") {
        Ok(n) if !n.is_empty() => n.parse()?,
        _ => std::thread::available_parallelism().map_or(2, |n| n.get().max(2)),
    };
    anyhow::ensure!(at_once > 0, "WORKER_JOBS must be at least 1");
    info!("Slyng worker: up to {at_once} jobs at a time");

    let url = env("API_GRPC_URL", "http://localhost:5178");
    tokio::spawn(worker.news.clone().deliver(url, db::password()));
    let (db, storage) = (worker.db.clone(), worker.storage.clone());
    tokio::spawn(async move {
        loop {
            if let Err(e) = sweep(&db, &storage).await {
                warn!("Couldn't clear old files: {e:#}");
            }
            tokio::time::sleep(Duration::from_secs(300)).await;
        }
    });

    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    let stopping = worker.stopping.clone();
    let wake = worker.news.wake.clone();
    let mut working = tokio::spawn(async move { worker.work(at_once).await });
    tokio::select! {
        ended = &mut working => return Ok(ended?),
        _ = term.recv() => {}
        _ = tokio::signal::ctrl_c() => {}
    }
    info!("Stopping; unfinished jobs go back in the queue");
    stopping.store(true, Relaxed);
    wake.notify_one();
    Ok(working.await?)
}
