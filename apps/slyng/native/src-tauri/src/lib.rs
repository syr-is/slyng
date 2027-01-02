mod auth;
mod commands;
mod dashboard;
#[cfg(desktop)]
mod desktop;
mod push;
mod realtime;
mod session_store;
#[cfg(any(target_os = "macos", target_os = "ios"))]
mod apple_webview;

/// The window with the app itself. Every other one shows somebody else's page.
const MAIN: &str = "main";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
	use tauri::Manager;

	let builder = tauri::Builder::default()
		.plugin(tauri_plugin_store::Builder::default().build())
		.plugin(tauri_plugin_opener::init())
		.plugin(tauri_plugin_http::init());

	// Mobile: register the slyng:// scheme via the deep-link plugin so
	// the OAuth callback URL routes back into the app.
	#[cfg(any(target_os = "android", target_os = "ios"))]
	let builder = builder
		.plugin(tauri_plugin_deep_link::init())
		.plugin(tauri_plugin_dashboard_sheet::init());
	#[cfg(target_os = "android")]
	let builder = builder.plugin(tauri_plugin_unified_push::init(MAIN));

	let builder = builder
		.manage(auth::ClientHandle::new())
		.manage(realtime::RealtimeHandle::new())
		.setup(|_app| {
			#[cfg(desktop)]
			desktop::init(_app.handle());

			#[cfg(any(target_os = "macos", target_os = "ios"))]
			{
				// WKWebView refuses `navigator.mediaDevices` for two
				// independent reasons by default — Tauri's `tauri://`
				// custom scheme isn't treated as a secure context, and
				// the `WKUIDelegate` permission callback is unset so
				// every getUserMedia request is silently denied. Both
				// hooks below are private-API but mirror what every
				// Cordova / Capacitor / Ionic app ships in production.
				if let Some(window) = _app.get_webview_window("main") {
					apple_webview::enable_media_capture(&window);
				}
			}

			#[cfg(target_os = "ios")]
			{
				if let Some(window) = _app.get_webview_window("main") {
					ios::install_safe_area(&window);
				}
			}

			#[cfg(any(target_os = "android", target_os = "ios"))]
			{
				use tauri_plugin_deep_link::DeepLinkExt;
				let app_handle = _app.handle().clone();
				_app.deep_link().on_open_url(move |event| {
					for url in event.urls() {
						if url.scheme() == "slyng"
							&& url.host_str() == Some("auth")
							&& url.path() == "/callback"
						{
							auth::handle_callback_url(&app_handle, url.as_str());
						}
					}
				});
			}

			Ok(())
		})
		.on_window_event(|window, event| {
			// Without the app there is nobody to sign out or switch sites.
			if window.label() == MAIN && matches!(event, tauri::WindowEvent::Destroyed) {
				dashboard::close_all(window.app_handle());
			}
		})
		.invoke_handler(commands());

	builder
		.run(tauri::generate_context!())
		.expect("error while running tauri application");
}

/// The commands of the app. They are for its own page only: nothing here may
/// answer a dashboard, which has a window too. `permissions/app.toml` grants
/// them to the main window, and this is a second lock behind it.
fn commands<R: tauri::Runtime>() -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
	let run: Box<dyn Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync> = Box::new(tauri::generate_handler![
		#[cfg(desktop)]
		desktop::desktop_features,
		#[cfg(desktop)]
		desktop::restart,
		// Auth (orchestration: start_login + logout live in `auth.rs`).
		auth::start_login,
		auth::logout,
		commands::session_token,
		commands::me,
		commands::login_complete,
		// Servers + members + bans + invites + audit + trash.
		commands::servers_list,
		commands::server_get,
		commands::server_create,
		commands::server_update,
		commands::server_delete,
		commands::server_leave,
		commands::server_transfer_ownership,
		commands::server_channels,
		commands::server_members,
		commands::server_members_page,
		commands::server_voice_states,
		commands::server_create_channel,
		commands::member_kick,
		commands::member_ban,
		commands::member_unban,
		commands::list_bans,
		commands::member_messages,
		commands::member_message_stats,
		commands::purge_member_messages,
		commands::member_ban_history,
		commands::audit_log,
		commands::member_audit_log,
		commands::invites_create,
		commands::invites_list,
		commands::invite_delete,
		commands::update_invite,
		commands::trash_channels,
		commands::trash_roles,
		commands::trash_messages,
		// Top-level invites.
		commands::invite_preview,
		commands::invite_join,
		// Roles.
		commands::roles_list,
		commands::role_create,
		commands::role_update,
		commands::role_delete,
		commands::role_swap,
		commands::role_reorder,
		commands::role_assign,
		commands::role_unassign,
		commands::my_permissions,
		commands::role_permission_tree,
		commands::role_member_permissions,
		commands::role_restore,
		commands::role_hard_delete,
		// Channels.
		commands::channel_messages,
		commands::channel_send,
		commands::channel_edit_message,
		commands::channel_delete_message,
		commands::channel_clear_embeds,
		commands::channel_pins,
		commands::channel_pin,
		commands::channel_unpin,
		commands::channel_typing,
		commands::channel_update,
		commands::channel_delete,
		commands::channel_restore,
		commands::channel_hard_delete,
		commands::channel_restore_message,
		commands::channel_hard_delete_message,
		commands::channel_reorder,
		// Categories.
		commands::categories_list,
		commands::category_create,
		commands::category_update,
		commands::category_delete,
		commands::category_swap,
		commands::category_reorder,
		// Users.
		commands::users_me,
		commands::users_resolve,
		commands::users_update_me,
		commands::dm_channels,
		commands::create_dm,
		// Relations.
		commands::relations_snapshot,
		commands::list_friends,
		commands::list_blocked,
		commands::list_ignored,
		commands::friend_send,
		commands::friend_accept,
		commands::friend_decline,
		commands::friend_remove,
		commands::block,
		commands::unblock,
		commands::ignore,
		commands::unignore,
		// Voice / uploads / overrides.
		commands::voice_token,
		commands::upload_presign,
		commands::upload_finalize,
		commands::overrides_list,
		commands::overrides_for_channel,
		commands::overrides_for_category,
		commands::override_upsert,
		commands::override_delete,
		// Realtime (WS).
		realtime::realtime_connect,
		realtime::realtime_disconnect,
		realtime::realtime_send,
		realtime::realtime_subscribe_channels,
		realtime::realtime_unsubscribe_channels,
		realtime::realtime_send_typing,
		// Dashboards of bots.
		dashboard::dashboard_show,
		dashboard::dashboard_open,
		// Notifications on Android.
		push::push_ways,
		push::push_enable,
		push::push_disable,
		push::push_opened,
	]);
	move |invoke| {
		if invoke.message.webview_ref().label() != MAIN {
			invoke.resolver.reject("Only the app itself can do this");
			return true;
		}
		run(invoke)
	}
}

#[cfg(target_os = "ios")]
mod ios {
	use objc2::msg_send;
	use objc2::runtime::AnyObject;
	use objc2_foundation::NSString;
	use std::ffi::c_void;
	use tauri::WebviewWindow;

	const CONTENT_INSET_ADJUSTMENT_NEVER: i64 = 2;

	pub fn install_safe_area(window: &WebviewWindow) {
		let _ = window.with_webview(|webview| unsafe {
			let wkwebview: *mut AnyObject = webview.inner() as *mut _;
			if wkwebview.is_null() {
				return;
			}
			let scroll_view: *mut AnyObject = msg_send![wkwebview, scrollView];
			if !scroll_view.is_null() {
				let _: () = msg_send![
					scroll_view,
					setContentInsetAdjustmentBehavior: CONTENT_INSET_ADJUSTMENT_NEVER
				];
			}
			let js_ns = NSString::from_str(BOOTSTRAP_JS);
			let _: () = msg_send![
				wkwebview,
				evaluateJavaScript: &*js_ns,
				completionHandler: std::ptr::null::<c_void>()
			];
		});
	}

	const BOOTSTRAP_JS: &str = r#"
(function () {
  var apply = function () {
    var probe = document.getElementById('__slyng_sai_probe');
    if (!probe) {
      probe = document.createElement('div');
      probe.id = '__slyng_sai_probe';
      probe.style.cssText =
        'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
        'padding-top:env(safe-area-inset-top,0px);' +
        'padding-right:env(safe-area-inset-right,0px);' +
        'padding-bottom:env(safe-area-inset-bottom,0px);' +
        'padding-left:env(safe-area-inset-left,0px);';
      (document.body || document.documentElement).appendChild(probe);
    }
    var s = getComputedStyle(probe), d = document.documentElement;
    d.style.setProperty('--slyng-sai-top', s.paddingTop);
    d.style.setProperty('--slyng-sai-right', s.paddingRight);
    d.style.setProperty('--slyng-sai-bottom', s.paddingBottom);
    d.style.setProperty('--slyng-sai-left', s.paddingLeft);
  };
  window.__slyngSaiPoll = apply;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', apply, { once: true });
  } else {
    apply();
  }
  var t = null;
  window.addEventListener('resize', function () { clearTimeout(t); t = setTimeout(apply, 80); }, { passive: true });
  window.addEventListener('orientationchange', apply, { passive: true });
})();
"#;
}
