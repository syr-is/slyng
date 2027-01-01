fn main() {
	// No commands: only the app's Rust side opens a sheet.
	tauri_plugin::Builder::new(&[])
		.android_path("android")
		.ios_path("ios")
		.build();
}
