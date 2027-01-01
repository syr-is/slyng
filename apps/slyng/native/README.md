# @slyng/native

Tauri 2 shell wrapping the Slyng SvelteKit SPA. Lets the user point at any Slyng API host of their choice — first launch shows a setup screen; the chosen host is persisted via `@tauri-apps/plugin-store` and can be changed from Settings.

## Prerequisites

- Rust toolchain (`rustup default stable`)
- Tauri 2 system deps for your OS — see https://v2.tauri.app/start/prerequisites/
- Node 20+, pnpm

## Develop

```bash
pnpm install            # from repo root
pnpm --filter @slyng/native tauri:dev
```

Or just the SvelteKit frontend (no Tauri shell, useful for UI iteration in a browser):

```bash
pnpm --filter @slyng/native dev
```

## Build

```bash
pnpm --filter "@slyng/native^..." build                 # the packages it uses, once
pnpm --filter @slyng/native tauri build --no-sign       # this computer
pnpm --filter @slyng/native tauri android build --apk   # needs ANDROID_HOME and NDK_HOME
pnpm --filter @slyng/native tauri ios build --debug --target aarch64-sim   # needs Xcode and CocoaPods
```

Desktop files land in `src-tauri/target/release/bundle/`, Android's in `src-tauri/gen/android/app/build/outputs/`, and the iPhone simulator's in `src-tauri/gen/apple/build/`.

The icons come from two drawings, `src-tauri/icons/icon.svg` and `icon-android.svg`. After changing one, run `pnpm tauri icon src-tauri/icons/icon.json`.

## Release

1. Set `version` in `apps/slyng/native/package.json`. It is the only place the app's version is written.
2. Publish a GitHub release tagged with the same version, such as `v1.2.0`, with "Set as the latest release" turned off. If they differ, `.github/workflows/native.yml` stops before building.

The files appear on the release when every system has finished building. The workflow then marks it as the latest release, so download links keep pointing at the one before until the new files are there. To try a build without a release, run the workflow by hand and take the files from its page.

| File                                       | For                                   |
| ------------------------------------------ | ------------------------------------- |
| `Slyng-macos.dmg`                          | macOS, Apple silicon and Intel        |
| `Slyng-windows-x64.exe`                    | Windows                               |
| `Slyng-linux-x64.AppImage`, `.deb`, `.rpm` | Linux                                 |
| `Slyng-ios.ipa`                            | iPhone, through SideStore or AltStore |
| `Slyng-android.apk`                        | Android                               |
| `Slyng-android.aab`                        | uploading to Google Play              |

Each is also there as `Slyng-<version>-…`. The short names never change, so `https://github.com/<owner>/<repo>/releases/latest/download/Slyng-macos.dmg` keeps working. GitHub leaves prereleases out of `latest`.

The iPhone file isn't signed. SideStore and AltStore sign it with the Apple account of whoever installs it. The App Store and TestFlight would need a signed build, which the workflow doesn't make.

## Signing and updates

Everything here is optional. Add it under the repository's Settings → Secrets and variables → Actions. The summary of each run says what was signed. Keep a copy of every key somewhere safe, because GitHub never shows a secret again.

### macOS

Without it, macOS blocks the app until the person allows it in System Settings → Privacy & Security. This needs a paid Apple Developer membership.

| Secret                       | Where it comes from                                                                                                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `APPLE_CERTIFICATE`          | A "Developer ID Application" certificate from developer.apple.com, exported from Keychain Access as a `.p12`, then `base64 -i certificate.p12` |
| `APPLE_CERTIFICATE_PASSWORD` | The password you chose for the export                                                                                                          |
| `APPLE_ID`                   | The email of the Apple account                                                                                                                 |
| `APPLE_PASSWORD`             | An app-specific password from account.apple.com                                                                                                |
| `APPLE_TEAM_ID`              | Membership details on developer.apple.com                                                                                                      |

The first two sign the app. All five also notarise it, which is what removes the warning.

### Windows

Without it, SmartScreen warns before the installer runs. Use one of these:

- **Azure Artifact Signing**: secrets `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` and `AZURE_TENANT_ID` from an app registration that may sign with the profile, and variables `AZURE_SIGNING_ENDPOINT` (such as `https://weu.codesigning.azure.net`), `AZURE_SIGNING_ACCOUNT` and `AZURE_SIGNING_PROFILE`.
- **A certificate file**: secrets `WINDOWS_CERTIFICATE` (the `.pfx` in base64) and `WINDOWS_CERTIFICATE_PASSWORD`. Most new certificates come on a hardware key instead, and those can't be used here.

### Android

Android doesn't install unsigned apps. Without these the files are called `Slyng-android-unsigned.apk` and `.aab`, and there is no `Slyng-android.apk`. Make the key once and keep it: an app signed with another key can't replace the one people have.

```bash
keytool -genkeypair -v -storetype PKCS12 -keystore slyng.keystore -alias slyng -keyalg RSA -keysize 4096 -validity 10000
```

| Secret                      | Value                           |
| --------------------------- | ------------------------------- |
| `ANDROID_KEYSTORE`          | `base64 -i slyng.keystore`      |
| `ANDROID_KEYSTORE_PASSWORD` | The password you gave `keytool` |
| `ANDROID_KEY_ALIAS`         | `slyng`                         |

### Desktop updates

Without all three of the required values, the app has no update settings and never looks for updates. People on such a version have to download the next one themselves.

```bash
pnpm --filter @slyng/native tauri signer generate -w ~/slyng-updates.key
```

| Name                                 | Kind     | Value                                                                    |
| ------------------------------------ | -------- | ------------------------------------------------------------------------ |
| `TAURI_SIGNING_PRIVATE_KEY`          | secret   | The contents of `slyng-updates.key`                                      |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | secret   | Its password, if you set one                                             |
| `UPDATER_PUBLIC_KEY`                 | variable | The contents of `slyng-updates.key.pub`                                  |
| `UPDATER_ENDPOINT`                   | variable | `https://github.com/<owner>/<repo>/releases/latest/download/latest.json` |

This key is separate from the ones above. If it is lost, installed apps can't be updated any more. The phone apps never update themselves.

## Push to talk in other apps

On the desktop, function keys and combinations of Ctrl or Command with Shift work while another app is in front, during a call only. While registered, no other app gets that key, which is why single letters aren't. On Linux with Wayland every key works only while Slyng is in front.

## Dashboards

A bot's dashboard is somebody else's website, so it never gets into the app's own page. On the desktop it opens in a window of its own (`src-tauri/src/dashboard.rs`), and on a phone in a sheet (`src-tauri/plugins/dashboard-sheet`, in Swift and Kotlin).

- Every command is listed in `src-tauri/permissions/app.toml`, which only the main window is granted. Tauri refuses a command that isn't listed, so a new one has to be added there.
- Never name another window in `src-tauri/capabilities`, and never add `remote`.
- `cargo test --lib` in `src-tauri` opens a dashboard window with a pretend system and tries every command from it.

## Architecture notes

- API base URL is resolved at runtime via `@slyng/app-core/host`. The native app calls `setHost(<user-chosen URL>)` from `+layout.ts` after reading the persisted host out of `@tauri-apps/plugin-store`. If unset, the layout redirects to `/setup`.
- All API requests use `credentials: 'include'`. The API server's CORS allowlist must permit the Tauri webview origin (`tauri://localhost`, `https://tauri.localhost`); this is wired in `apps/slyng/api/src/main.ts`.
- The Android Studio and Xcode projects in `src-tauri/gen` are committed, as they hold our own changes. Don't run `tauri android init` or `tauri ios init` over them.
- `src/lib/desktop.svelte.ts` holds what only the desktop has. It hands the system-wide key to `@slyng/app-core`, which knows nothing about Tauri.
- Linux apps use the system's WebKitGTK. Most distributions build it without WebRTC, and there calls don't work; the rest of the app does.
