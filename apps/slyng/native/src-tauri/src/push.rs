//! Notifications with the app closed. Only the Android app has them: on a
//! computer and an iPhone every command says so.

use serde_json::Value;
use tauri::{AppHandle, Runtime};

#[cfg(target_os = "android")]
use tauri::Manager;
#[cfg(target_os = "android")]
use tauri_plugin_unified_push::{Enable, Push};

#[cfg(not(target_os = "android"))]
const ELSEWHERE: &str = "Notifications aren't available in this app";

/// Which apps could deliver them, which one does, and whether Android lets us.
#[tauri::command]
pub async fn push_ways<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
	#[cfg(target_os = "android")]
	return app.state::<Push<R>>().ways().await;
	#[cfg(not(target_os = "android"))]
	{
		let _ = app;
		Err(ELSEWHERE.into())
	}
}

/// Asks the person if it has to, and gives the address the site should send to.
#[tauri::command]
pub async fn push_enable<R: Runtime>(
	app: AppHandle<R>,
	account: String,
	key: String,
	way: Option<String>,
) -> Result<Value, String> {
	#[cfg(target_os = "android")]
	return app.state::<Push<R>>().enable(Enable { account, key, way }).await;
	#[cfg(not(target_os = "android"))]
	{
		let _ = (app, account, key, way);
		Err(ELSEWHERE.into())
	}
}

#[tauri::command]
pub async fn push_disable<R: Runtime>(app: AppHandle<R>, account: String) -> Result<(), String> {
	#[cfg(target_os = "android")]
	return app.state::<Push<R>>().disable(account).await;
	#[cfg(not(target_os = "android"))]
	{
		let _ = (app, account);
		Err(ELSEWHERE.into())
	}
}

/// Where the notification leads that was tapped, once.
#[tauri::command]
pub async fn push_opened<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
	#[cfg(target_os = "android")]
	return app.state::<Push<R>>().opened().await;
	#[cfg(not(target_os = "android"))]
	{
		let _ = app;
		Err(ELSEWHERE.into())
	}
}
