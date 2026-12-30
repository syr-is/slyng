//! The queue and the records, both in SurrealDB over its HTTP endpoint.
//!
//! It speaks CBOR, because in JSON the database guesses types from the text: a
//! DID, or a message like "note:this", would be turned into a record id.

use anyhow::{Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use ciborium::Value as Cbor;
use serde::Serialize;
use serde_json::{Map, Value};
use std::time::Duration;

const NONE: u64 = 6;
const RECORD_ID: u64 = 8;
const DATETIME: u64 = 12;

#[derive(Clone)]
pub struct Db {
    http: reqwest::Client,
    url: String,
    namespace: String,
    database: String,
    user: String,
    pass: String,
}

/// The database understood, and said no. Asking again won't help.
#[derive(Debug)]
pub struct Rejected(String);
impl std::fmt::Display for Rejected {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "database: {}", self.0)
    }
}
impl std::error::Error for Rejected {}

#[derive(Serialize)]
struct Request<'a, V> {
    id: u8,
    method: &'a str,
    params: (&'a str, &'a V),
}

impl Db {
    pub fn from_env() -> Result<Self> {
        let url = crate::env("SURREALDB_URL", "ws://localhost:8100/rpc");
        Ok(Self {
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(60))
                .build()?,
            // The API connects to the same address over a socket.
            url: match url.strip_prefix("ws") {
                Some(rest) => format!("http{rest}"),
                None => url,
            },
            namespace: crate::env("SURREALDB_NAMESPACE", "slyng"),
            database: crate::env("SURREALDB_DATABASE", "slyng"),
            user: crate::env("SURREALDB_USER", "root"),
            pass: password(),
        })
    }

    async fn once(&self, sql: &str, vars: &impl Serialize) -> Result<Vec<Value>> {
        let mut body = Vec::new();
        ciborium::into_writer(
            &Request {
                id: 1,
                method: "query",
                params: (sql, vars),
            },
            &mut body,
        )?;
        let reply = self
            .http
            .post(&self.url)
            .basic_auth(&self.user, Some(&self.pass))
            .header("Accept", "application/cbor")
            .header("Content-Type", "application/cbor")
            .header("Surreal-NS", &self.namespace)
            .header("Surreal-DB", &self.database)
            .body(body)
            .send()
            .await?;
        if reply.status() == reqwest::StatusCode::PAYLOAD_TOO_LARGE {
            return Err(Rejected("too large".into()).into());
        }
        let reply = reply.error_for_status()?.bytes().await?;
        let reply = plain(ciborium::from_reader(&reply[..])?).context("database: no answer")?;
        if let Some(error) = reply.get("error") {
            return Err(Rejected(error.to_string()).into());
        }
        let Some(Value::Array(statements)) = reply.get("result") else {
            anyhow::bail!("database: no result");
        };
        // When a transaction fails, only one of its statements says why.
        let failed = |s: &&Value| s["status"] != "OK";
        let why = statements
            .iter()
            .filter(failed)
            .find(|s| !s["result"].to_string().contains("not executed"))
            .or_else(|| statements.iter().find(failed));
        match why {
            Some(s) => Err(Rejected(s["result"].to_string()).into()),
            None => Ok(statements.iter().map(|s| s["result"].clone()).collect()),
        }
    }

    /// Results of each statement. Two writes to one row at the same moment make
    /// the database refuse one of them, so those are tried again.
    pub async fn query(&self, sql: &str, vars: impl Serialize) -> Result<Vec<Value>> {
        let mut attempt = 0;
        loop {
            match self.once(sql, &vars).await {
                Err(e) if attempt < 8 && e.to_string().contains("can be retried") => {
                    attempt += 1;
                    let wait = 20 * attempt + rand::random::<u64>() % 40;
                    tokio::time::sleep(Duration::from_millis(wait)).await;
                }
                done => return done,
            }
        }
    }

    /// Like `query`, but sits out a short loss of the database. For statements
    /// that do no harm when they run twice.
    pub async fn insist(&self, sql: &str, vars: impl Serialize) -> Result<Vec<Value>> {
        let mut wait = Duration::from_secs(1);
        loop {
            match self.query(sql, &vars).await {
                Err(e) if wait.as_secs() < 16 && !e.is::<Rejected>() => {
                    tokio::time::sleep(wait).await;
                    wait *= 2;
                }
                done => return done,
            }
        }
    }

    /// The rows of the last statement.
    pub async fn rows(&self, sql: &str, vars: impl Serialize) -> Result<Vec<Value>> {
        Ok(match self.insist(sql, vars).await?.pop() {
            Some(Value::Array(rows)) => rows,
            _ => vec![],
        })
    }
}

pub fn password() -> String {
    crate::env("SURREALDB_PASS", "slyng-dev-password")
}

pub fn datetime(at: DateTime<Utc>) -> Cbor {
    Cbor::Tag(
        DATETIME,
        Box::new(Cbor::Array(vec![
            at.timestamp().into(),
            at.timestamp_subsec_nanos().into(),
        ])),
    )
}

/// How JavaScript writes a date.
pub fn iso(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// A value as the API would write it in JSON. `None` for what it would leave out.
fn plain(value: Cbor) -> Option<Value> {
    Some(match value {
        Cbor::Null => Value::Null,
        Cbor::Bool(b) => b.into(),
        Cbor::Text(s) => s.into(),
        Cbor::Float(f) => f.into(),
        Cbor::Integer(n) => {
            let n = i128::from(n);
            match (i64::try_from(n), u64::try_from(n)) {
                (Ok(n), _) => n.into(),
                (_, Ok(n)) => n.into(),
                _ => Value::Null,
            }
        }
        Cbor::Array(items) => items
            .into_iter()
            .map(|v| plain(v).unwrap_or(Value::Null))
            .collect(),
        Cbor::Map(entries) => Value::Object(
            entries
                .into_iter()
                .filter_map(|(k, v)| Some((k.into_text().ok()?, plain(v)?)))
                .collect::<Map<_, _>>(),
        ),
        Cbor::Tag(NONE, _) => return None,
        Cbor::Tag(DATETIME, inner) => {
            let parts: (i64, u32) = inner.deserialized().ok()?;
            iso(DateTime::from_timestamp(parts.0, parts.1)?).into()
        }
        Cbor::Tag(RECORD_ID, inner) => match plain(*inner)? {
            Value::String(id) => id.into(),
            parts => match parts[1].as_str() {
                Some(id) => format!("{}:{id}", parts[0].as_str()?).into(),
                None => format!("{}:{}", parts[0].as_str()?, parts[1]).into(),
            },
        },
        Cbor::Tag(_, inner) => plain(*inner)?,
        _ => Value::Null,
    })
}
