# Slyng

Federated real-time chat on the syr platform. Slyng exists to showcase syr's
platform-delegation capabilities, and human-driven people discovery as an
alternative to an algorithmic shared-heap architecture.

## Dev

```bash
docker compose up -d   # SurrealDB + MinIO + LiveKit
pnpm install
pnpm dev               # all apps
# or
pnpm dev:slyng         # just the chat app
```

The app listens on `http://localhost:5174`. API on `:5175`. Adjust `.env` to bind a LAN IP if testing across devices.

### App in Docker

The API and web client can run in containers instead of on the host — both live behind an opt-in `app` compose profile, so a plain `docker compose up -d` still brings up infra only.

**Full stack (infra + API + web):**

```bash
docker compose --profile app up -d
```

Then open the app at your `PUBLIC_URL` (e.g. `http://192.168.1.10:5174`). The API container connects to the other services by name and reads secrets + `PUBLIC_URL` from `.env`, so it matches a host-run API against the same SurrealDB — existing accounts and sessions stay valid.

**Just the web client** (keep the API on the host):

```bash
SLYNG_API_PROXY=http://host.docker.internal:5175 docker compose up -d slyng-web
```

The web container's Vite dev proxy forwards `/api`, `/ws` and `/.well-known` to `SLYNG_API_PROXY` — the containerized `slyng-api` by default, or override it to point at a host-run API (`pnpm dev:api`) or any LAN address.

The web app's own source hot-reloads (bind-mounted). Editing a shared package (`@slyng/ui`, `@slyng/app-core`, …), the API or the worker needs a rebuild: `docker compose build slyng-web slyng-api slyng-worker`.

### Account exports and imports

People can take their account to another server as one file, under Settings, Export and import. Putting those files together and reading them back is done by `slyng-worker`, a separate Rust program, so that it never slows down chat. The `app` profile starts one. With the API on your own machine, start it yourself:

```bash
cargo run --manifest-path packages/rust/Cargo.toml -p slyng-worker
```

Its defaults match the services in `docker-compose.yml`. It doesn't read `.env`, so if you changed the database or storage settings there, export them first. Without a worker everything else works, and exports and imports wait in the queue until one starts. [DEPLOYMENT.md](DEPLOYMENT.md#account-exports-and-imports) explains how to run more of them.

### Local identity provider

Slyng can act as a full syr instance: users can sign up locally (username +
password) and get a `did:syr` identity hosted by slyng itself — no external
syr instance required. Configure in `.env` (see `.env.example` for details):

```
SLYNG_JWT_SECRET=...            # ≥32 chars — signs session/platform tokens
PLATFORM_DELEGATE_SECRET=...    # ≥32 chars — encrypts delegate keys at rest; treat like a KMS key
SLYNG_REGISTRATION_MODE=open    # open | invite_only | closed
```

Generate secrets with `openssl rand -hex 32`. Both must stay stable across
restarts; changing `PLATFORM_DELEGATE_SECRET` invalidates every existing
delegation.

### LiveKit (voice/video)

Voice and video use a self-hosted [LiveKit](https://livekit.io) SFU running in Docker. The `docker compose up -d` command starts it alongside SurrealDB and MinIO.

Calls are end-to-end encrypted. Browsers make their own keys and pass them to each other sealed, so LiveKit and the API only carry sound and video they can't open. They still see who is in a call, when, and who is speaking. A server that swapped the keys while passing them on would leave people with different codes under "Call encryption", which is why the code is there to compare. Browsers without support for encrypted calls can't join them.

For **cross-device testing**, set `LIVEKIT_NODE_IP` in `.env` to your machine's LAN IP so ICE candidates are routable:

```
LIVEKIT_NODE_IP=192.168.1.10
LIVEKIT_URL=ws://192.168.1.10:7880
```

> **macOS Docker hairpin NAT caveat:** When LiveKit is hosted on the same machine you're testing from, the host device may be able to receive audio but not send it. This is a Docker Desktop for Mac limitation — the container's port mapping doesn't handle traffic that originates from and routes back to the same host correctly. Other devices on the LAN work fine bidirectionally. This does not occur on Linux (native Docker) or in production deployments.

## Voice / video / screen share — browser setup

Voice features use `navigator.mediaDevices.getUserMedia` / `getDisplayMedia`, which browsers only expose in a **secure context**: HTTPS, or `http://localhost` / `127.0.0.1`. On a bare-IP LAN origin like `http://192.168.1.10:5174`, these APIs are `undefined` and joining a voice channel will toast "media unavailable".

Two options: serve over HTTPS, or whitelist the insecure origin for development.

### Chrome / Edge / Brave — whitelist an insecure origin

1. Open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`
2. Enable **"Insecure origins treated as secure"**
3. In the textbox, add your LAN origin(s). Example for a machine at `192.168.1.10` running on the default ports:
   ```
   http://192.168.1.10:5174,http://192.168.1.10:5175
   ```
   Comma-separate multiple origins. Include the API origin if it differs from the app's — needed for the WebSocket handshake.
4. **Relaunch** Chrome (the banner at the bottom of the flags page).
5. Also visit `chrome://settings/content/microphone` and `chrome://settings/content/camera` — confirm the origin is not blocked.

### Firefox — enable insecure media-device access

1. `about:config`
2. Set both:
   - `media.devices.insecure.enabled` → `true`
   - `media.getusermedia.insecure.enabled` → `true`
3. Restart Firefox.

### Safari

Safari has no equivalent dev toggle. Use HTTPS (run Vite with `--https` + a `mkcert`-signed cert) or test from `localhost`.

### HTTPS alternative (any browser)

```bash
brew install mkcert
mkcert -install
mkcert 192.168.1.10 localhost
```

Point the Vite `server.https` config at the generated `.pem` pair. The API needs the same treatment for WS to work over `wss://`.

## First-time voice setup

1. Open **avatar menu → Settings → Audio**.
2. Click **Test microphone** — the level meter should respond to speech. If the meter is dead, check the browser's mic permission chip in the address bar.
3. **Video** tab → **Start preview** to confirm the camera.
4. Join a voice channel → use the camera / screen-share toggles in the bottom-left voice controls.

## Desktop and phone apps

Download them from the [latest release](https://github.com/syr-is/slyng/releases/latest), or use these links:

| System  | File                                                                                                                                                                                                                                                                    |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS   | [Slyng-macos.dmg](https://github.com/syr-is/slyng/releases/latest/download/Slyng-macos.dmg)                                                                                                                                                                             |
| Windows | [Slyng-windows-x64.exe](https://github.com/syr-is/slyng/releases/latest/download/Slyng-windows-x64.exe)                                                                                                                                                                 |
| Linux   | [AppImage](https://github.com/syr-is/slyng/releases/latest/download/Slyng-linux-x64.AppImage), [deb](https://github.com/syr-is/slyng/releases/latest/download/Slyng-linux-x64.deb), [rpm](https://github.com/syr-is/slyng/releases/latest/download/Slyng-linux-x64.rpm) |
| iPhone  | [Slyng-ios.ipa](https://github.com/syr-is/slyng/releases/latest/download/Slyng-ios.ipa), see below                                                                                                                                                                      |
| Android | [Slyng-android.apk](https://github.com/syr-is/slyng/releases/latest/download/Slyng-android.apk)                                                                                                                                                                         |

The app asks for the address of your Slyng server when it first opens.

If a release isn't signed, your system warns you first:

- **macOS**: Apple hasn't notarised Slyng yet, so your Mac blocks it at first.
  1. Drag Slyng to Applications and open it. Close the warning.
  2. Open System Settings → Privacy & Security, scroll down and choose Open Anyway next to Slyng.
  3. Confirm with Open. Your Mac remembers this.
- **Windows**: choose More info → Run anyway.
- **Android**: the file above is missing, because Android doesn't install unsigned apps.
- **Linux**: nothing to do. Make the AppImage executable with `chmod +x` before opening it.

### iPhone

Slyng isn't in the App Store. You can install `Slyng-ios.ipa` on iOS 15.4 or later with one of these, using your own Apple account:

- [SideStore](https://docs.sidestore.io/docs/installation/prerequisites) needs a computer once, to set it up. After that the phone does everything itself.
- [AltStore Classic](https://faq.altstore.io) needs a Mac or PC running AltServer on the same Wi-Fi, for installing and for refreshing.

Download the file on your phone, then add it in the store's My Apps tab. From iOS 16 on, turn on Developer Mode under Settings → Privacy & Security first. With a free Apple account, Apple allows three such apps at a time, and each stops opening after 7 days unless you refresh it in the store.

[apps/slyng/native](apps/slyng/native/README.md) explains how to build the apps, make a release, and set up signing and automatic updates.

## Project layout

| Path                         | What                                                   |
| ---------------------------- | ------------------------------------------------------ |
| `apps/slyng/web`             | SvelteKit SPA (web client)                             |
| `apps/slyng/native`          | Tauri desktop and phone apps                           |
| `apps/slyng/api`             | NestJS API + WS gateway                                |
| `packages/rust/slyng-worker` | Prepares account exports and imports in the background |
| `packages/proto`             | How the worker and the API talk (gRPC)                 |
| `packages/ts/types`          | Shared Zod schemas (`@slyng/types`)                    |
| `packages/ts/ui`             | shadcn-svelte component package (`@slyng/ui`)          |

See `CLAUDE.md` for conventions.

## Encrypted direct messages

A direct message between two people can be end-to-end encrypted. Open the conversation, press "Not encrypted" at the top and turn it on. It can't be turned off again, and what was said before stays as it was. Groups, server channels and bots are not encrypted.

How it works:

- Every browser or app makes its own keys and keeps them in IndexedDB, where nothing can read them out. The server gets the public halves.
- Your first device is trusted by itself. Each later one has to be approved on a device you already use, by comparing a short code. Every change to your devices is signed by a trusted device, and the people you write with check those signatures themselves.
- A conversation has a random key, sealed for each device of both people. Whenever a device is added or removed, the next message uses a new key. A newly approved device is given the older keys by the one that approved it.
- Messages, replies, file names and files are encrypted with that key and signed by the device that sent them. Search runs on your device. Notifications only say there is a new message.
- Each conversation has a 30-digit code that is the same for both people. If it matches, nobody sits in between. If someone starts over without their old devices, the other person is warned and has to accept the new code before writing again.

What it doesn't do:

- The server still sees who writes to whom and when, roughly how long messages are, how big files are, and reactions. It can hold messages back, change their order or show an older version of an edit. The time a message was written is signed too, so an old message sent again under a new date shows both dates. Differences under five minutes are not pointed out.
- There is no forward secrecy between key changes: someone who gets into a device can read everything that device can.
- The web app comes from the server. Whoever runs it could ship altered code that gives your messages away.
- A removed device keeps what it already received. Keys stay in a browser after you sign out, so remove devices you no longer have under Settings, Security.
- Lose all your devices and the encrypted history is gone. Clearing the browser's data counts as losing that device.
- Link previews, GIF search and sharing from your syr uploads are not offered, because they would tell others what you share. Encrypted files can be up to 100 MB.

## Bots and webhooks

**A webhook** is an address that posts to one channel. Create it under Server settings → Webhooks, then:

```bash
curl -H 'content-type: application/json' -d '{"content": "Build passed"}' "$WEBHOOK_URL"
```

Each address takes 30 messages a minute.

**A bot** is an account for a program. Open `/developers` on your Slyng site to make one, copy its token and add it to a server you manage. It has a name, a picture and roles like any member, and a "Bot" label. The bot itself can run anywhere with Node 20 or later, your own computer included, because it only connects out to your site:

```sh
npm install @slyng/bot
```

```js
import { Client } from "@slyng/bot";

const client = new Client({ url: "https://chat.example" });

client.on("messageCreate", async (message) => {
  if (message.content === "!ping") await message.reply("Pong!");
});

await client.login(process.env.SLYNG_TOKEN);
```

[Its own README](packages/ts/bot/README.md) covers slash commands, buttons, menus, forms, embeds, direct messages, and playing sound and video in calls. `examples/iptv-bot` plays streams from an `.m3u` list in a voice channel.

What to know:

- A bot can do what its roles allow in the servers it is in, and nothing in account settings.
- It can write first only to people it shares a server with, and that arrives under Message requests. Write to a bot first, or use one of its commands in a direct message, and there is no request.
- Each bot can have five tokens. Revoking one disconnects whatever uses it and leaves the others working.
- A bot is private until you make it public. Then anyone with its install link can add it to a server they manage, and choose what it may do there, up to what they may do themselves.
- Conversations with bots can't be end-to-end encrypted. Calls still are, with a bot in them, but a bot in a call can hear and see it like anyone else there.
- A bot has its own DID, hosted on the server it was made on. Its signing key is thrown away when it is created, so it can't sign in with a password or move to another server.

`@slyng/bot` talks gRPC. The definition is in [`packages/proto/bot.proto`](packages/proto/bot.proto), so you can make a client in another language. [DEPLOYMENT.md](DEPLOYMENT.md) says how to let it through your proxy. Bots can also use the HTTP API, with `Authorization: Bot <token>`. The API serves its reference at `/reference`, and the WebSocket event numbers are in `packages/ts/types/src/ws.ts`.

## Message requests

The first message from someone who isn't your friend goes to Message requests, without a notification. You see its text, but no pictures or link previews, and can accept, decline or block. They aren't told if you decline.

## Licence

Slyng is licensed under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). You can run, change and share it. If you change it and let other people use your version over a network, you have to offer them its source code.

The crates that come from syr stay under MIT, as marked in their `Cargo.toml`: `syr-crypto-core`, `syr-crypto-aegis`, `syr-crypto-sigil`, `syr-did` and `slyng-idp-crypto` in `packages/rust`.

`packages/proto`, `packages/ts/bot`, `packages/ts/call-keys` and `examples` are under MIT too, so a bot can have any licence you like.
