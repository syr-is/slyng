//! What only the desktop app has: a push-to-talk key that works in every
//! app, and updates.

use tauri::{AppHandle, Manager, Runtime, State};

#[derive(Clone, serde::Serialize)]
pub struct Features {
	system_keys: bool,
	updates: bool,
}

pub fn init<R: Runtime>(app: &AppHandle<R>) {
	let system_keys = can_listen_system_wide()
		&& app
			.plugin(tauri_plugin_global_shortcut::Builder::new().build())
			.is_ok();
	// The release workflow adds this section, with the address to ask and the
	// key updates are signed with. Without it there is nothing to check.
	let updates = app.config().plugins.0.contains_key("updater")
		&& app
			.plugin(tauri_plugin_updater::Builder::new().build())
			.is_ok();
	app.manage(Features {
		system_keys,
		updates,
	});
}

/// Wayland has no way to do it. Registering would seem to work, and then
/// only hear keys pressed in X11 apps.
fn can_listen_system_wide() -> bool {
	!cfg!(target_os = "linux") || std::env::var_os("WAYLAND_DISPLAY").is_none()
}

#[tauri::command]
pub fn desktop_features(features: State<'_, Features>) -> Features {
	features.inner().clone()
}

#[tauri::command]
pub fn restart<R: Runtime>(app: AppHandle<R>) {
	app.request_restart();
}
