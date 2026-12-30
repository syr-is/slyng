//! News to and from the API: how jobs are going, and that there are new ones.
//! Nothing depends on it. Without it people see progress later.

use anyhow::Result;
use futures::StreamExt;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use std::{sync::Arc, time::Duration};
use tokio::{
    sync::{broadcast, Notify},
    time::Instant,
};
use tokio_stream::wrappers::BroadcastStream;
use tonic::{metadata::MetadataValue, transport::Endpoint, Request};
use tracing::{info, warn};

tonic::include_proto!("slyng.worker.v1");
use transfers_client::TransfersClient;

#[derive(Clone)]
pub struct News {
    reports: broadcast::Sender<Report>,
    pub wake: Arc<Notify>,
}

impl News {
    pub fn new() -> Self {
        Self {
            reports: broadcast::channel(1024).0,
            wake: Arc::default(),
        }
    }

    pub fn report(&self, transfer: &str, status: Status, progress: u32, eta: Option<u32>) {
        // Fails when nobody is connected, and then nobody would have read it.
        let _ = self.reports.send(Report {
            transfer_id: transfer.to_owned(),
            status: status.into(),
            progress,
            eta_seconds: eta,
        });
    }

    /// Stay connected for good.
    pub async fn deliver(self, url: String, database_password: String) {
        let mut wait = Duration::from_secs(1);
        loop {
            let since = Instant::now();
            let ended = self.connection(&url, &database_password).await;
            if since.elapsed() > Duration::from_secs(60) {
                wait = Duration::from_secs(1);
            }
            match ended {
                Ok(()) => info!("The API closed the connection"),
                Err(e) => warn!("No connection to the API at {url}: {e:#}"),
            }
            tokio::time::sleep(wait).await;
            wait = (wait * 2).min(Duration::from_secs(30));
        }
    }

    async fn connection(&self, url: &str, database_password: &str) -> Result<()> {
        let channel = Endpoint::from_shared(url.to_owned())?
            .connect_timeout(Duration::from_secs(10))
            // Notices a server that vanished without a word.
            .http2_keep_alive_interval(Duration::from_secs(30))
            .keep_alive_timeout(Duration::from_secs(20))
            .keep_alive_while_idle(true)
            .connect()
            .await?;
        let reports = BroadcastStream::new(self.reports.subscribe())
            // An error means some were missed. The next one makes up for them.
            .filter_map(|report| async { report.ok() });
        let mut request = Request::new(reports);
        let bearer: MetadataValue<_> = format!("Bearer {}", token(database_password)).parse()?;
        request.metadata_mut().insert("authorization", bearer);
        // The answer may not start before the API has something to say, so this
        // can wait for long. Reports go out all the same.
        let mut wakes = TransfersClient::new(channel)
            .connect(request)
            .await?
            .into_inner();
        while wakes.message().await?.is_some() {
            self.wake.notify_one();
        }
        Ok(())
    }
}

/// Both sides know the database password, so there is no other secret to set up.
fn token(database_password: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(database_password.as_bytes())
        .expect("any length of key will do");
    mac.update(b"slyng-worker");
    hex::encode(mac.finalize().into_bytes())
}
