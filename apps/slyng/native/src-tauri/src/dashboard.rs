//! Dashboards of bots: websites of other people, shown in a web view of their
//! own. On a computer that is another window, on a phone a sheet over the app.
//!
//! That web view loads the same page of the site that a browser would, with the
//! same ticket. It keeps its cookies apart from the app's, forgets them when it
//! closes, and can't use any command: see `permissions/app.toml`.

use crate::auth::ClientHandle;
use serde::Deserialize;
use tauri::{AppHandle, Runtime, State};
use url::Url;

/// Where the site serves the page around a dashboard.
const PAGE: &str = "/api/dashboards/frame/";

/// Which dashboard it is, so that the same one doesn't get a second window.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(mobile, allow(dead_code))]
pub struct Place {
	channel_id: String,
	bot_did: String,
	/// Of the dashboard, as the person was shown it.
	origin: Url,
}

/// Brings its window to the front. False if there is none.
#[tauri::command]
pub fn dashboard_show<R: Runtime>(app: AppHandle<R>, place: Place) -> bool {
	#[cfg(desktop)]
	return window::show(&app, &place);
	#[cfg(mobile)]
	{
		let _ = (app, place);
		false
	}
}

/// `url` is what the site gave for opening it. After an error the ticket in it
/// is still unused, and a browser can have it.
#[tauri::command]
pub async fn dashboard_open<R: Runtime>(
	app: AppHandle<R>,
	state: State<'_, ClientHandle>,
	url: Url,
	place: Place,
	name: String,
	dark: bool,
) -> Result<(), String> {
	let client = state.current().await.ok_or("Not connected to a site")?;
	check(&url, client.base(), &place.origin)?;
	#[cfg(desktop)]
	return window::open(&app, url, &place, &name, dark).map_err(|e| e.to_string());
	#[cfg(mobile)]
	{
		use tauri::Manager;
		let _ = name;
		app.state::<tauri_plugin_dashboard_sheet::Sheet<R>>()
			.open(told(url, "sheet", dark), domain(&place.origin), dark)
			.await
	}
}

/// When the person signs out, switches to another site, or closes the app.
pub fn close_all<R: Runtime>(app: &AppHandle<R>) {
	#[cfg(desktop)]
	window::close_all(app);
	#[cfg(mobile)]
	{
		use tauri::Manager;
		let app = app.clone();
		tauri::async_runtime::spawn(async move {
			app.state::<tauri_plugin_dashboard_sheet::Sheet<R>>()
				.close()
				.await
		});
	}
}

/// Only the page of the site they use, and never a dashboard that is the site.
fn check(url: &Url, site: &Url, dashboard: &Url) -> Result<(), &'static str> {
	let web = |url: &Url| matches!(url.scheme(), "https" | "http") && url.has_host();
	if !web(url) || url.origin() != site.origin() || !url.path().starts_with(PAGE) {
		return Err("This isn't a dashboard of the site");
	}
	if !web(dashboard) || dashboard.origin() == site.origin() {
		return Err("This dashboard has no website of its own");
	}
	Ok(())
}

/// Tells the page where it is, as it has no app around it to look at.
fn told(mut url: Url, shown_in: &str, dark: bool) -> Url {
	url.query_pairs_mut()
		.append_pair("in", shown_in)
		.append_pair("mode", if dark { "dark" } else { "light" });
	url
}

/// The host as it is written in addresses: other alphabets stay `xn--`.
fn domain(url: &Url) -> String {
	let host = url.host_str().unwrap_or_default();
	match url.port() {
		Some(port) => format!("{host}:{port}"),
		None => host.to_string(),
	}
}

#[cfg(desktop)]
mod window {
	use super::{domain, told, Place, PAGE};
	use std::hash::{DefaultHasher, Hash, Hasher};
	use tauri::webview::{NewWindowResponse, PageLoadEvent, PermissionResponse};
	use tauri::{AppHandle, Manager, Runtime, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
	use tauri_plugin_opener::OpenerExt;
	use url::Url;

	/// No capability may ever name these windows.
	const LABEL: &str = "dashboard-";
	/// Where the page goes when it wants to be closed. Nothing is there.
	const CLOSED: &str = "/dashboards/closed";

	fn label(place: &Place) -> String {
		let mut hash = DefaultHasher::new();
		(&place.channel_id, &place.bot_did, place.origin.as_str()).hash(&mut hash);
		format!("{LABEL}{:016x}", hash.finish())
	}

	pub fn show<R: Runtime>(app: &AppHandle<R>, place: &Place) -> bool {
		let Some(window) = app.get_webview_window(&label(place)) else {
			return false;
		};
		let _ = window.unminimize();
		window.set_focus().is_ok()
	}

	pub fn open<R: Runtime>(
		app: &AppHandle<R>,
		url: Url,
		place: &Place,
		name: &str,
		dark: bool,
	) -> tauri::Result<()> {
		let label = label(place);
		let theme = if dark { Theme::Dark } else { Theme::Light };
		let site = url.clone();
		let (here, elsewhere) = (site.clone(), place.origin.clone());
		let (closer, closing) = (app.clone(), label.clone());
		let opener = app.clone();

		WebviewWindowBuilder::new(
			app,
			&label,
			WebviewUrl::External(told(url, "window", dark)),
		)
		// The domain first: the bot's creator chose the name.
		.title(format!("{} · {name}", domain(&place.origin)))
		.inner_size(960.0, 720.0)
		.min_inner_size(360.0, 400.0)
		.theme(Some(theme))
		// Cookies and storage of its own, gone when it closes.
		.incognito(true)
		.general_autofill_enabled(false)
		.devtools(false)
		// Or a page can't let people drag things on Windows.
		.disable_drag_drop_handler()
		.on_permission_request(|_, _| PermissionResponse::Deny)
		.on_download(|_, _| false)
		.on_navigation(move |to| match step(to, &here, &elsewhere) {
			Step::Go => true,
			Step::Stay => false,
			Step::Close => {
				close(&closer, &closing);
				false
			}
		})
		// macOS and Linux ask the one above about frames too, and don't say so.
		// This one is only about the window itself.
		.on_page_load(move |window, page| {
			let gone = page.url().scheme() != "about" && page.url().origin() != site.origin();
			if page.event() == PageLoadEvent::Started && gone {
				close(window.app_handle(), window.label());
			}
		})
		// The dashboard can't open windows. This is the page around it, after
		// the person was shown the address and agreed.
		.on_new_window(move |to, _| {
			if to.scheme() == "https" {
				let _ = opener.opener().open_url(to.as_str(), None::<&str>);
			}
			NewWindowResponse::Deny
		})
		.build()?;
		Ok(())
	}

	pub fn close_all<R: Runtime>(app: &AppHandle<R>) {
		for window in all(app) {
			let _ = window.destroy();
		}
	}
	pub fn all<R: Runtime>(app: &AppHandle<R>) -> Vec<WebviewWindow<R>> {
		let windows = app.webview_windows().into_values();
		windows.filter(|w| w.label().starts_with(LABEL)).collect()
	}

	/// A moment later, as its web view is waiting for an answer right now.
	fn close<R: Runtime>(app: &AppHandle<R>, label: &str) {
		if let Some(window) = app.get_webview_window(label) {
			tauri::async_runtime::spawn(async move {
				let _ = window.destroy();
			});
		}
	}

	#[derive(Debug, PartialEq)]
	pub enum Step {
		Go,
		Stay,
		Close,
	}

	/// Where the page, or a frame in it, may go: the page itself, and the
	/// dashboard it frames.
	pub fn step(to: &Url, site: &Url, dashboard: &Url) -> Step {
		if to.origin() == site.origin() {
			return match to.path() {
				CLOSED => Step::Close,
				path if path.starts_with(PAGE) => Step::Go,
				_ => Step::Stay,
			};
		}
		let empty = matches!(to.as_str(), "about:blank" | "about:srcdoc");
		if empty || to.origin() == dashboard.origin() {
			Step::Go
		} else {
			Step::Stay
		}
	}
}

#[cfg(all(test, desktop))]
mod tests {
	use super::window::{step, Step};
	use super::*;
	use crate::{commands, MAIN};
	use serde_json::json;
	use tauri::ipc::{CallbackFn, InvokeBody};
	use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY};
	use tauri::webview::InvokeRequest;
	use tauri::{App, Manager, WebviewWindow, WebviewWindowBuilder};

	const SITE: &str = "https://chat.example/api/dashboards/frame/did%3Asyr%3Abot#ticket";

	fn url(text: &str) -> Url {
		text.parse().unwrap()
	}
	fn place() -> Place {
		Place {
			channel_id: "channel".into(),
			bot_did: "did:syr:bot".into(),
			origin: url("https://dash.example"),
		}
	}
	/// The app with the capabilities it ships with, and a dashboard open.
	fn app() -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
		let app = mock_builder()
			.plugin(tauri_plugin_opener::init())
			.invoke_handler(commands())
			.build(tauri::generate_context!(test = true))
			.unwrap();
		if app.get_webview_window(MAIN).is_none() {
			WebviewWindowBuilder::new(&app, MAIN, Default::default())
				.build()
				.unwrap();
		}
		window::open(app.handle(), url(SITE), &place(), "Scores", true).unwrap();
		let dashboard = window::all(app.handle()).remove(0);
		(app, dashboard)
	}
	/// What a page at `from` gets when it calls a command: the error, if any.
	fn call(window: &WebviewWindow<MockRuntime>, command: &str, from: &str) -> Option<String> {
		get_ipc_response(
			window,
			InvokeRequest {
				cmd: command.into(),
				callback: CallbackFn(0),
				error: CallbackFn(1),
				url: url(from),
				body: InvokeBody::Json(json!({ "apiHost": "https://chat.example" })),
				headers: Default::default(),
				invoke_key: INVOKE_KEY.into(),
			},
		)
		.err()
		.map(|e| e.to_string())
	}
	const APP_PAGE: &str = if cfg!(windows) {
		"http://tauri.localhost"
	} else {
		"tauri://localhost"
	};

	/// The names between two marks, one on each line.
	fn names(text: &str, from: &str, to: &str) -> Vec<String> {
		let inside = text.split_once(from).unwrap().1.split_once(to).unwrap().0;
		let mut names: Vec<_> = inside
			.lines()
			.map(|line| line.trim().trim_matches(['"', ',']))
			.filter(|line| !line.is_empty() && !line.starts_with(['/', '#']))
			.map(|line| line.rsplit("::").next().unwrap().to_string())
			.collect();
		names.sort();
		names
	}
	fn declared() -> Vec<String> {
		names(
			include_str!("../permissions/app.toml"),
			"commands.allow = [",
			"]",
		)
	}

	#[test]
	fn every_command_is_declared() {
		let handled = names(include_str!("lib.rs"), "tauri::generate_handler![", "\n\t]);");
		assert!(handled.len() > 100);
		assert_eq!(declared(), handled);
	}

	#[test]
	fn a_dashboard_cannot_call_a_command() {
		let (app, dashboard) = app();
		let main = app.get_webview_window(MAIN).unwrap();
		let plugins = [
			"plugin:store|load",
			"plugin:store|get",
			"plugin:http|fetch",
			"plugin:opener|open_url",
			"plugin:event|listen",
			"plugin:event|emit",
			"plugin:window|get_all_windows",
			"plugin:webview|get_all_webviews",
			"plugin:updater|check",
			"plugin:global-shortcut|register",
		];
		for command in declared().iter().map(String::as_str).chain(plugins) {
			// Also if it somehow got to the address of the app.
			for from in [SITE, "https://dash.example/slyng", APP_PAGE] {
				let error = call(&dashboard, command, from);
				assert!(
					error.as_ref().is_some_and(|e| e.contains("not allowed")),
					"{command} from {from}: {error:?}"
				);
			}
		}
		// The same call is let through for the app. It fails later, as the
		// state it needs isn't there in this test.
		for command in ["session_token", "logout", "dashboard_open"] {
			let error = call(&main, command, APP_PAGE);
			assert!(
				!error.as_ref().is_some_and(|e| e.contains("not allowed")),
				"{command}: {error:?}"
			);
		}
	}

	#[test]
	fn the_handler_refuses_other_windows_by_itself() {
		// Nothing is declared here, so Tauri lets local pages call everything.
		let app = mock_builder()
			.invoke_handler(commands())
			.build(mock_context(noop_assets()))
			.unwrap();
		let other = WebviewWindowBuilder::new(&app, "dashboard-1", Default::default())
			.build()
			.unwrap();
		let error = call(&other, "session_token", APP_PAGE).unwrap();
		assert!(error.contains("Only the app itself"), "{error}");
	}

	#[test]
	fn no_capability_reaches_further_than_the_main_window() {
		for file in std::fs::read_dir("capabilities").unwrap() {
			let text = std::fs::read_to_string(file.unwrap().path()).unwrap();
			let capability: serde_json::Value = serde_json::from_str(&text).unwrap();
			assert_eq!(capability["windows"], json!([MAIN]));
			assert!(capability.get("webviews").is_none() && capability.get("remote").is_none());
		}
	}

	#[test]
	fn the_same_dashboard_has_one_window_and_signing_out_finds_it() {
		let (app, _) = app();
		assert!(window::show(app.handle(), &place()));
		let other = Place {
			origin: url("https://other.example"),
			..place()
		};
		assert!(!window::show(app.handle(), &other));
		let open = window::all(app.handle());
		assert_eq!(open.len(), 1);
		assert_ne!(open[0].label(), MAIN);
	}

	#[test]
	fn it_stays_with_the_page_and_its_dashboard() {
		let go = |to: &str| step(&url(to), &url(SITE), &url("https://dash.example"));
		assert_eq!(go(SITE), Step::Go);
		assert_eq!(go("https://dash.example/board?x=1"), Step::Go);
		assert_eq!(go("about:blank"), Step::Go);
		assert_eq!(go("https://chat.example/dashboards/closed"), Step::Close);
		for to in [
			"https://chat.example/channels/@me",
			"https://chat.example.evil.example/api/dashboards/frame/x",
			"http://chat.example/api/dashboards/frame/x",
			"https://dash.example:8443/",
			"https://evil.example/",
			"tauri://localhost/",
			"http://tauri.localhost/",
			"file:///etc/passwd",
			"javascript:alert(1)",
			"data:text/html,hi",
		] {
			assert_eq!(go(to), Step::Stay, "{to}");
		}
	}

	#[test]
	fn only_a_page_of_the_site_is_opened() {
		let site = url("https://chat.example");
		let dash = url("https://dash.example");
		assert!(check(&url(SITE), &site, &dash).is_ok());
		for page in [
			"https://dash.example/api/dashboards/frame/x",
			"https://chat.example/channels/@me",
			"tauri://localhost/api/dashboards/frame/x",
		] {
			assert!(check(&url(page), &site, &dash).is_err(), "{page}");
		}
		for dashboard in ["https://chat.example/x", "tauri://localhost", "file:///x"] {
			assert!(check(&url(SITE), &site, &url(dashboard)).is_err(), "{dashboard}");
		}
	}

	#[test]
	fn the_page_is_told_where_it_is_and_keeps_its_ticket() {
		assert_eq!(
			told(url(SITE), "window", true).as_str(),
			"https://chat.example/api/dashboards/frame/did%3Asyr%3Abot?in=window&mode=dark#ticket"
		);
		assert_eq!(domain(&url("https://bücher.example:8443")), "xn--bcher-kva.example:8443");
	}
}
