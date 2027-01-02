fn main() {
	// No commands: the page asks the app's Rust side, which asks this.
	tauri_plugin::Builder::new(&[])
		.android_path("android")
		.build();
}
