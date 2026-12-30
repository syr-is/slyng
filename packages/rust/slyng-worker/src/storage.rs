//! Files in S3-compatible storage. Everything is streamed, whatever its size.

use anyhow::{Context, Result};
use futures::{stream::BoxStream, StreamExt, TryStreamExt};
use object_store::{
    aws::{AmazonS3, AmazonS3Builder},
    buffered::BufWriter,
    path::Path,
    Attribute, Attributes, ClientOptions, ObjectStore,
};
use std::{io::Read, sync::Arc, time::Duration};
use tokio::{io::AsyncWriteExt, time::timeout};

const PART: usize = 8 * 1024 * 1024;
const STALLED: Duration = Duration::from_secs(60);
/// Putting a big file together takes the storage a while after the last byte.
const STALLED_WRITE: Duration = Duration::from_secs(300);

#[derive(Clone)]
pub struct Storage {
    store: Arc<AmazonS3>,
    pub public_base: String,
}

pub struct Download {
    pub size: u64,
    stream: BoxStream<'static, object_store::Result<bytes::Bytes>>,
}

impl Download {
    pub async fn next(&mut self) -> Result<Option<bytes::Bytes>> {
        let chunk = timeout(STALLED, self.stream.try_next()).await;
        Ok(chunk.context("storage stopped answering")??)
    }
}

impl Storage {
    pub fn from_env() -> Result<Self> {
        let endpoint = crate::env("S3_ENDPOINT", "http://localhost:8343");
        let bucket = crate::env("S3_BUCKET", "slyng");
        let public = crate::env("S3_PUBLIC_URL", &format!("{endpoint}/{bucket}"));
        let store = AmazonS3Builder::new()
            .with_endpoint(endpoint.trim_end_matches('/'))
            .with_bucket_name(&bucket)
            .with_region(crate::env("S3_REGION", "us-east-1"))
            .with_access_key_id(crate::env("S3_ACCESS_KEY_ID", "slyng-access-key"))
            .with_secret_access_key(crate::env("S3_SECRET_ACCESS_KEY", "slyng-secret-key"))
            .with_virtual_hosted_style_request(false)
            .with_client_options(
                ClientOptions::new()
                    .with_allow_http(true)
                    // The default limit covers the whole download, so a big file
                    // would never finish. Stalled ones are caught per chunk.
                    .with_timeout_disabled()
                    .with_connect_timeout(Duration::from_secs(10)),
            )
            .build()?;
        Ok(Self {
            store: Arc::new(store),
            public_base: public.trim_end_matches('/').to_owned(),
        })
    }

    /// `None` if there is no such file.
    pub async fn open(&self, key: &str) -> Result<Option<Download>> {
        let found = timeout(STALLED, self.store.get(&Path::parse(key)?)).await;
        match found.context("storage stopped answering")? {
            Err(object_store::Error::NotFound { .. }) => Ok(None),
            Err(e) => Err(e.into()),
            Ok(object) => Ok(Some(Download {
                size: object.meta.size,
                stream: object.into_stream(),
            })),
        }
    }

    /// Every file in a folder, with its size.
    pub async fn list(&self, folder: &str, mut each: impl FnMut(&str, u64)) -> Result<()> {
        let mut list = self.store.list(Some(&Path::parse(folder)?));
        while let Some(object) = timeout(STALLED, list.next())
            .await
            .context("storage stopped answering")?
        {
            let object = object?;
            each(object.location.as_ref(), object.size);
        }
        Ok(())
    }

    pub async fn write(
        &self,
        key: &str,
        mime: &str,
        from: &mut impl Read,
        mut each: impl FnMut(usize) -> Result<()>,
    ) -> Result<()> {
        let attributes = Attributes::from_iter([(Attribute::ContentType, mime.to_owned())]);
        let mut to = BufWriter::with_capacity(self.store.clone(), Path::parse(key)?, PART)
            .with_attributes(attributes)
            .with_max_concurrency(2);
        let mut buffer = vec![0; 256 * 1024];
        let copied: Result<()> = async {
            loop {
                let n = from.read(&mut buffer)?;
                if n == 0 {
                    return Ok(());
                }
                timeout(STALLED_WRITE, to.write_all(&buffer[..n]))
                    .await
                    .context("storage stopped answering")??;
                each(n)?;
            }
        }
        .await;
        match copied {
            Ok(()) => Ok(timeout(STALLED_WRITE, to.shutdown())
                .await
                .context("storage stopped answering")??),
            Err(e) => {
                let _ = timeout(STALLED, to.abort()).await;
                Err(e)
            }
        }
    }

    pub async fn delete(&self, key: &str) -> Result<()> {
        match self.store.delete(&Path::parse(key)?).await {
            Err(object_store::Error::NotFound { .. }) => Ok(()),
            other => Ok(other?),
        }
    }
}

/// Whether a key is a plain path inside `folder`, whoever wrote it.
pub fn is_inside(folder: &str, key: &str) -> bool {
    key.len() > folder.len()
        && key.len() <= 1024
        && key.starts_with(folder)
        && !key.contains("..")
        && !key.contains(['\\', '?', '#'])
        && Path::parse(key).is_ok_and(|path| path.as_ref() == key)
}
