//! A sheet over the phone app with a web view that has nothing to do with the
//! app's own: no commands, no message handlers, and cookies of its own. On
//! Android it even runs in another process.

#![cfg(any(target_os = "android", target_os = "ios"))]

use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, Runtime};
use url::Url;

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_dashboard_sheet);

pub struct Sheet<R: Runtime>(PluginHandle<R>);

#[derive(serde::Serialize)]
struct Page {
	url: Url,
	domain: String,
	dark: bool,
}

impl<R: Runtime> Sheet<R> {
	/// `url` is the site's page around the dashboard, and `domain` that of the
	/// dashboard. An error means that nothing was loaded.
	pub async fn open(&self, url: Url, domain: String, dark: bool) -> Result<(), String> {
		self.0
			.run_mobile_plugin_async::<serde_json::Value>("open", Page { url, domain, dark })
			.await
			.map(drop)
			.map_err(|e| e.to_string())
	}

	pub async fn close(&self) {
		let _ = self
			.0
			.run_mobile_plugin_async::<serde_json::Value>("close", ())
			.await;
	}
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
	Builder::new("dashboard-sheet")
		.setup(|app, api| {
			#[cfg(target_os = "android")]
			let handle = api.register_android_plugin("is.syr.slyng.dashboard", "SheetPlugin")?;
			#[cfg(target_os = "ios")]
			let handle = api.register_ios_plugin(init_plugin_dashboard_sheet)?;
			app.manage(Sheet(handle));
			Ok(())
		})
		.build()
}
