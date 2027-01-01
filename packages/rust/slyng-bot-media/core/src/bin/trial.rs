//! `trial '<json>'`: joins the calls it is told to and shows them one test
//! picture. Prints a line of JSON every two seconds and at the end.

use std::time::{Duration, Instant};

use slyng_bot_media::{runtime, usage, Broadcast, Call, Codec, Error, JoinOptions};

fn main() -> Result<(), Error> {
    let plan: serde_json::Value = serde_json::from_str(&std::env::args().nth(1).expect("a plan"))?;
    let text = |value: &serde_json::Value| value.as_str().unwrap_or_default().to_string();
    let bytes = |value: &serde_json::Value| -> Vec<u8> {
        value
            .as_array()
            .into_iter()
            .flatten()
            .map(|b| b.as_u64().unwrap_or(0) as u8)
            .collect()
    };
    runtime().block_on(async {
        let codecs: Vec<_> = text(&plan["codecs"])
            .split(',')
            .filter_map(Codec::parse)
            .collect();
        let source = Broadcast::test_picture(
            &codecs,
            plan["bitrate"].as_u64().unwrap_or(2_500_000) as u32,
        )?;
        let mut calls = Vec::new();
        for call in plan["calls"].as_array().into_iter().flatten() {
            let joined = Call::join(JoinOptions {
                url: text(&plan["url"]),
                token: text(&call["token"]),
                key: bytes(&call["key"]),
                key_index: call["index"].as_u64().unwrap_or(0) as u8,
                their_key: call["theirKey"]
                    .is_array()
                    .then(|| bytes(&call["theirKey"])),
                only_tcp: plan["onlyTcp"].as_bool().unwrap_or(false),
            })
            .await?;
            joined.attach(&source).await?;
            joined.tell("trial", b"hello".to_vec());
            calls.push(joined);
        }
        let end = Instant::now() + Duration::from_secs(plan["seconds"].as_u64().unwrap_or(20));
        // Joining costs more than staying, so it isn't counted.
        tokio::time::sleep(Duration::from_secs(3)).await;
        let (mut before, mut since) = (usage().0, Instant::now());
        while Instant::now() < end {
            tokio::time::sleep(Duration::from_secs(2)).await;
            let (cpu, memory) = usage();
            let load = (cpu - before) / since.elapsed().as_secs_f64() * 100.0;
            (before, since) = (cpu, Instant::now());
            let all: Vec<_> = calls.iter().map(|call| call.stats().to_json()).collect();
            println!(
                "{}",
                serde_json::json!({ "load": load, "memory": memory, "calls": all })
            );
        }
        for call in &calls {
            call.leave();
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
        Ok(())
    })
}
