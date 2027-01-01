# Calls and video for bots, in Rust

These crates do calls for bots: joining, encryption, and playing files, streams and broadcasts. Bots in Python always use them, through `slyng-bot-media`. Bots on Node use them if they ask for it, through `@slyng/bot-media`. Without that, `@slyng/bot` does the same in TypeScript, which stays the default.

| Folder        | What is in it                                                                     |
| ------------- | --------------------------------------------------------------------------------- |
| `core`        | Everything that does something. Knows nothing of Node or Python                   |
| `node`        | The module for Node, made with napi-rs. Only translates                           |
| `python`      | The module for Python, made with PyO3. Only translates                            |
| `conformance` | Key exchanges made by `packages/ts/call-keys`, which `core` has to get right      |
| `notices.mjs` | Collects the licenses of everything that is compiled in, and refuses unknown ones |

What the classes look like is up to the libraries: `packages/ts/bot/src/voice/native.ts` and `packages/py/slyng-bot/slyng/voice.py`.

The crates have a workspace of their own because the others in `packages/rust` are AGPL and these are MIT. They must never depend on those.

## Why this way

LiveKit has a library for Rust. It didn't fit: it takes only samples and encodes sound again for each call, its frame encryption always uses 128 bits where our apps use 256, and it has no builds for Linux with musl. So the transport is [str0m](https://github.com/algesten/str0m), and talking to LiveKit and encrypting frames is our own code, as in TypeScript.

WebAssembly, which the rest of the bot libraries share, doesn't fit this part. It can't open UDP sockets by itself, and sending is what is worth having in Rust.

ffmpeg stays a separate program that people install. That keeps its license and its crashes out of ours, and lets people use their own build of it.

## How it works inside

| File                                 | What it does                                                              |
| ------------------------------------ | ------------------------------------------------------------------------- |
| `livekit.rs`, `peer.rs`, `relay.rs`  | Signalling, the two connections of a call, and the ways through a network |
| `call.rs`, `exchange.rs`, `frame.rs` | One call: keys, members, coming back, what it sends and receives          |
| `player.rs`, `playout.rs`, `gate.rs` | Players and broadcasts, the clock, and reading no faster than needed      |
| `ffmpeg.rs`, `source.rs`, `probe.rs` | ffmpeg and ffprobe as child processes, and what they may open             |
| `stream.rs`, `subtitles.rs`          | The list of versions, sounds and subtitles that viewers choose from       |
| `host.rs`                            | The queue through which a program hears what happened                     |

- **Threads.** Two for the whole program, however many calls there are. The thread of JavaScript or Python stays free.
- **One task for each call** owns its connections, its signalling and its keys. A player hands each encoded frame to all its calls without copying it, and each call encrypts and packs it for itself.
- **Events** wait in one queue. Node and Python empty it on their own thread, right after each thing they ask for and whenever they are woken. So listeners have heard of a pause when `pause()` returns, as in TypeScript. Nobody's code is called while a lock is held. After 200 events, whatever else the program has to do gets its turn. Sound and pictures in the queue take 32 MB at most, and then the oldest go. Nothing else is ever left out. What goes wrong in a listener doesn't stop the events after it.
- **Leaving.** A bot is in a call until `leave()`, or until the last handle in Rust is gone. An output is one, and so is whatever plays in the call. Node and Python keep theirs until the call is over. Whoever leaves while getting back in finishes that first, so that the server hears of it and doesn't go on showing the bot.
- **When something is too slow.** A call that falls behind leaves frames out and goes on at the next keyframe, without the others noticing. If ffmpeg is too fast, we stop reading from it, and it waits.
- **Lost packets** are sent again byte for byte from the last 2048 of each track. str0m would send them on a track of their own, which LiveKit doesn't have for sound.

str0m has no clock: after an address of the server is added it has to be told the time, or it waits for a packet that never comes. Calls without anyone else in them need tests of their own for this reason.

## What differs from TypeScript

- What others send only comes to the bot while it listens to `audio` or `video`. TypeScript gets it either way.
- A broadcast only fits calls of the same kind, or `attach()` fails with `other_media`.
- `parsePlaylist()` and, on Node, `probe()` and `createAudioDecoder()` are always the ones in TypeScript.

Every fix for calls is needed twice, as long as there are two versions. `core/src/player_tests.rs` has the same cases as the tests in `packages/ts/bot/test/voice`.

## What was measured

All of it on one Mac with Apple silicon that was busy with other work, without a real network in between. Read the numbers as rough ones.

Memory and load of an early version, which only sent, next to TypeScript. Load is in percent of one core and leaves out ffmpeg:

| Program          | 1 call        | 3 calls      | 25 calls       |
| ---------------- | ------------- | ------------ | -------------- |
| Rust from Node   | 4.0 %, 59 MB  | 6.0 %, 67 MB | 34.8 %, 138 MB |
| Rust from Python | 3.3 %, 27 MB  | 6.5 %, 34 MB | 33.6 %, 93 MB  |
| TypeScript       | 6.1 %, 159 MB | 11 %, 245 MB | 47.4 %, 677 MB |

Packets larger than 100 bytes thrown away on their way from the bot, in 720p at 2.5 Mbit/s with sound, a minute each, with one viewer in Chromium:

| Version                | Lost on the way | Video never repaired | Freezes | Sound never repaired |
| ---------------------- | --------------- | -------------------- | ------- | -------------------- |
| TypeScript, 3 %        | 243 of 8498     | 1                    | 0       | 1                    |
| TypeScript, 10 %       | 893 of 9286     | 0                    | 5       | 0                    |
| str0m's own RTX, 10 %  | 854 of 8842     | 18                   | 3       | 0 (with ours)        |
| **This version, 3 %**  | 246 of 8661     | 0                    | 0       | 0                    |
| **This version, 10 %** | 920 of 9547     | 0                    | 0       | 0                    |

One bot in Python was in three calls for ten minutes, with a live stream in two of them and something else in the third, and a viewer in each. It took between 236 and 246 MB, and 237 MB at the end. Nothing stalled, all three pictures were moving each minute, and the sound in one browser was 18 ms after its picture at the start and 3 ms at the end. `LONG_RUN=10` with `bot-long-run.spec.ts` does this again, for any number of minutes.

## What hasn't been tested

- **A whole day.** Before this becomes the default on Node, a bot should be in many calls for a day without its memory growing.
- **Real networks**: little bandwidth, long delays, loss in both directions, and NAT. TURN was tested over UDP, TCP and TLS on one computer.
- **IPv6** has unit tests, and no call has gone over it.
- **Calls on anything but a Mac with Apple silicon.** Linux on arm64 was built with the same steps as for a release, and loaded by Node and Python with glibc and musl. The others, and Windows above all, have only been described in the workflow, which has not run on GitHub yet.

## Working on it

It needs Rust, and ffmpeg for the tests.

```sh
cargo test -p slyng-bot-media
cargo clippy --all-targets -- -D warnings
```

With Docker, these also join calls on a real LiveKit server. `udp`, `tcp` and `tls` are the ways to reach the TURN server next to it:

```sh
. core/tests/servers.sh up udp
cargo test -p slyng-bot-media --test livekit -- --ignored --test-threads 1
. core/tests/servers.sh down
```

`node packages/ts/bot-media/build.mjs` puts the module for Node where `@slyng/bot` finds it. With `SLYNG_NATIVE=1`, the tests of both libraries fail instead of skipping what needs the modules. `BOT_MEDIA=native` runs the browser tests in `apps/slyng/e2e` with this version.

`.github/workflows/bot-media.yml` builds both modules for each system and adds them to a release: macOS on arm64 and x64, Linux on x64 and arm64 with glibc 2.28 or musl, and Windows on x64. Node's module for Windows has to be built with Microsoft's compiler. Nothing goes to npm or PyPI.
