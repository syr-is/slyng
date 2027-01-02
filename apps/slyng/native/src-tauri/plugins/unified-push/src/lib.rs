//! UnifiedPush for the Android app: another app on the phone, or Google's
//! services, keeps the connection and wakes this one when something comes.
//! <https://unifiedpush.org>

#![cfg(target_os = "android")]

use serde::Serialize;
use serde_json::Value;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Emitter, Manager, Runtime};

pub struct Push<R: Runtime>(PluginHandle<R>);

/// Who to notify, and how.
#[derive(Serialize)]
pub struct Enable {
	pub account: String,
	/// The public key of the site. Nobody else can send to what comes back.
	pub key: String,
	/// The app that delivers, if the person picked one.
	pub way: Option<String>,
}

#[derive(Serialize)]
struct Account {
	account: String,
}

#[derive(Serialize)]
struct Listen {
	handler: Channel,
}

impl<R: Runtime> Push<R> {
	async fn run(&self, command: &str, with: impl Serialize) -> Result<Value, String> {
		self.0
			.run_mobile_plugin_async(command, with)
			.await
			.map_err(|e| e.to_string())
	}

	/// The apps that could deliver, and which one does.
	pub async fn ways(&self) -> Result<Value, String> {
		self.run("ways", ()).await
	}

	/// Gives the address and the keys that the site needs.
	pub async fn enable(&self, with: Enable) -> Result<Value, String> {
		self.run("enable", with).await
	}

	pub async fn disable(&self, account: String) -> Result<(), String> {
		self.run("disable", Account { account }).await.map(drop)
	}

	/// Where the notification leads that was tapped last. Only tells it once.
	pub async fn opened(&self) -> Result<Value, String> {
		self.run("opened", ()).await
	}
}

/// What happens by itself goes to the window `to`, as the event `push`.
pub fn init<R: Runtime>(to: &'static str) -> TauriPlugin<R> {
	Builder::new("unified-push")
		.setup(move |app, api| {
			let handle = api.register_android_plugin("is.syr.slyng.push", "PushPlugin")?;
			let page = app.clone();
			let handler = Channel::new(move |event| {
				if let InvokeResponseBody::Json(event) = event {
					if let Ok(event) = serde_json::from_str::<Value>(&event) {
						let _ = page.emit_to(to, "push", event);
					}
				}
				Ok(())
			});
			handle.run_mobile_plugin::<Value>("listen", Listen { handler })?;
			app.manage(Push(handle));
			Ok(())
		})
		.build()
}
