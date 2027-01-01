# Calls and video for bots, in Rust

This is a proposal with a trial behind it. Nothing here is released, and `@slyng/bot` still uses its TypeScript code. The trial is in `core`, `node`, `python` and `trial`, and in `apps/slyng/e2e/trial`.

## Recommendation

**Build it on str0m, with our own LiveKit signalling and our own frame encryption.** Use one Rust core, with a thin module for Node and one for Python. Don't use the `livekit` crate.

- It works. Encrypted VP8, VP9, H.264 and Opus, encoded once by ffmpeg, arrived in Chromium through the same LiveKit client and encryption worker that our apps use. 25 calls with 25 different keys ran from one program.
- It saves a lot of memory. With 25 calls, Node takes 138 MB instead of 677 MB.
- It saves some processor time, but not a lot: about a quarter with 25 calls. Encoding the picture costs more than sending it to 25 calls, and stays in ffmpeg either way.
- It is small: 6 to 8 MB for each system.

**It can't replace the TypeScript code yet.** The trial has no key exchange, doesn't come back after a broken connection, and can't use a TURN server. Lost packets were a problem in the trial, and [aren't anymore](#lost-packets). The [build plan](#build-plan) starts with these.

If Node were the only goal, the gain in speed alone would hardly pay for a rewrite. The reasons to do it are one implementation for Node and Python, and the memory.

## The candidates

| What we need                       | `livekit` 0.15.0                                                   | str0m 0.26.0 with our own code                  |
| ---------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------- |
| VP8, VP9 and H.264 already encoded | Yes                                                                | Yes, tested                                     |
| Opus already encoded               | **No.** It takes samples and encodes them again in each call       | Yes, tested                                     |
| Several versions of a picture      | One track for each, as today                                       | One track for each, tested with three           |
| Our frame encryption               | **Not as it is.** The crate always uses 128 bits, our apps use 256 | Yes, tested in both directions                  |
| Keyframe requests for each track   | Yes                                                                | Yes, they arrive                                |
| Resending, bandwidth, pacing       | Yes, from libwebrtc                                                | Yes, from str0m                                 |
| TCP                                | Yes                                                                | str0m does ICE, the sockets are ours. Tested    |
| TURN                               | Yes                                                                | Ours to add, with the `turn-client-proto` crate |
| Linux with musl, such as Alpine    | **No builds of libwebrtc**                                         | Yes, see [sizes](#systems-and-sizes)            |
| Download to build it               | 113 to 272 MB of libwebrtc for each system                         | Only crates                                     |
| Licence                            | Apache-2.0, libwebrtc is BSD                                       | MIT or Apache-2.0                               |

`livekit` was checked in its source and never run. A fork could close the gap in the encryption, as libwebrtc itself can use 256 bits and only the crate doesn't pass that on. We would then maintain a fork of a C++ binding, and still encode the sound 25 times for 25 calls. An [open issue](https://github.com/livekit/rust-sdks/issues/1764) also describes about 135 MB taken by an encoder nobody uses, when a track is paused before its first frame.

webrtc-rs wasn't tried, as str0m does the job.

WebAssembly doesn't fit this part. It can't open UDP sockets by itself, so the host language would have to do the sending, which is the part worth moving to Rust.

## What was measured

One ffmpeg makes a test picture of 1280 by 720 at 30 frames a second and 2.5 Mbit/s, and a tone. Each call gets its own key. Chromium watches the first and the last call, and has to show the right picture, moving, and play the right tone. Each run took about 30 seconds.

Load is the percentage of one processor core, and leaves out ffmpeg, which takes about 44 % by itself to make this picture and encode it in VP8.

| Program            | 1 call        | 3 calls      | 25 calls       |
| ------------------ | ------------- | ------------ | -------------- |
| Rust alone         | 3.2 %, 14 MB  | 6.4 %, 22 MB | 31 %, 81 MB    |
| Rust from Node     | 4.0 %, 59 MB  | 6.0 %, 67 MB | 34.8 %, 138 MB |
| Rust from Python   | 3.3 %, 27 MB  | 6.5 %, 34 MB | 33.6 %, 93 MB  |
| TypeScript, as now | 6.1 %, 159 MB | 11 %, 245 MB | 47.4 %, 677 MB |

In all twelve runs every call stayed connected, and the viewers lost no packets, had no freezes and saw no encryption errors. The latest frame went out 11 ms late in Rust and 52 ms late in TypeScript.

Read these numbers as rough ones:

- Each was measured once, on a Mac with Apple silicon that was busy with other work. Differences of one or two points mean nothing.
- The comparison isn't quite even. The TypeScript code sent prepared files, while the Rust code also read ffmpeg's output and received a viewer's microphone. That favours TypeScript.
- All of it ran on one computer, without a real network in between.
- The TypeScript code was the unfinished version of the `feat/1.4-bot-calls` branch.

Other runs, each with Rust alone:

| What                                        | Result                                                                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| VP9, 1 call                                 | Works. Chromium dropped 31 of 750 frames after decoding, none were lost on the way                                                          |
| H.264, 1 call                               | Works                                                                                                                                       |
| VP8, H.264 and VP9 at once, 1 call          | Works, as three tracks. 5.2 %, 19 MB                                                                                                        |
| TCP only, 1 and 3 calls                     | Works. One frame went out 486 ms late at the start                                                                                          |
| 3 % of the bot's larger packets thrown away | **Only partly** in the trial: 3 video and 44 sound packets never arrived, with 3 freezes. Repaired since, see [Lost packets](#lost-packets) |

### Lost packets

A test in between threw away packets of the bot larger than 100 bytes: one call, VP8 in 720p at 2.5 Mbit/s with sound, a minute each, one viewer in Chromium. One run for each row.

| Version                                        | Lost on the way | Video never repaired | Freezes | Sound never repaired |
| ---------------------------------------------- | --------------- | -------------------- | ------- | -------------------- |
| TypeScript, 3 %                                | 243 of 8498     | 1                    | 0       | 1                    |
| TypeScript, 10 %                               | 893 of 9286     | 0                    | 5       | 0                    |
| str0m's own repair, 10 %, no limit             | 854 of 8842     | 18                   | 3       | 0 (with ours)        |
| str0m's own repair, 10 %, with its upper limit | 854 of 8832     | 23                   | 7       | 0 (with ours)        |
| **Ours on str0m, 3 %**                         | 246 of 8661     | 0                    | 0       | 0                    |
| **Ours on str0m, 10 %**                        | 920 of 9547     | 0                    | 0       | 0                    |

str0m sends lost packets again on a track of their own (RTX). LiveKit has none for sound, so str0m never repaired that. Now `peer.rs` keeps the last 2048 packets of each track as they were sent and sends the same bytes again, as the TypeScript version does. Real networks with delay and little bandwidth haven't been tested.

## What isn't proven

- **The key exchange.** The trial gets its keys from the test. The real one needs P-256 and ML-KEM-768, which `aws-lc-rs` has.
- **Coming back** after a broken connection, and moving to another server.
- **TURN**, over UDP, TCP or TLS. TypeScript has it.
- **Real networks**: loss in both directions, little bandwidth, NAT, IPv6.
- **More than half a minute** in a call, and more than two calls with viewers at once.
- **The Slyng app as a viewer.** The trial used `livekit-client` 2.18.3 with the key settings of our app, without the app around it.
- **New keys during a call.** Each call started with a different key number, but none changed.
- **Receiving video**, subtitles, the list of sounds and pictures, and encoding only what someone watches.
- **Events** from Rust to JavaScript or Python. The trial only asks for statistics.
- **Running on Windows and Intel Macs.** See below for what was built and what was loaded.

## What the trial taught us

- **str0m has no clock.** After an address of the server is added, it has to be told the time, or it waits for a packet that never comes. In a call where nobody else is, this left the second connection unfinished, and LiveKit removed the bot after 20 seconds. Tests need a call without viewers for this reason.
- **We need our own packetizers.** str0m's VP9 packetizer reads the frame to find keyframes, and ours is encrypted. The trial uses str0m's RTP mode and cuts frames itself.
- **One pipe from ffmpeg is enough.** Matroska carries all pictures and sounds with their times. Today's code opens a pipe for each, which Rust can't easily do on Windows.
- **Only the `e2ee` option of `livekit-client` fits.** With `encryption`, it also encrypts data messages, which our apps don't do.

## Interface

Node and Python get the same objects with the same names, in the style of each language. What exists in `@slyng/bot/voice` today stays as it is, so bots don't have to change.

| Object      | What it is                                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------- |
| `Call`      | One call the bot is in: members, the code to compare, sound and video of others, `leave()`                      |
| `Player`    | Plays into one call, with its own position. **This is the usual way**: what one call does never changes another |
| `Broadcast` | Plays something once for any number of calls, which share its position. Nobody gets one without asking for it   |
| `Output`    | Takes frames that the bot encoded itself                                                                        |

`Player` and `Broadcast` have the same controls: `play`, `pause`, `resume`, `seek`, `setVolume`, `stop`, and `position`, `duration`, `state`. A `Broadcast` also has `attach(call)`, `detach(call)` and `calls`. It belongs to no call, so a command in any channel, a web page or a timer can control it. Who may do so is up to the bot.

```javascript
const player = new Player(call);
await player.play(film);

const radio = new Broadcast();
await radio.play(station);
radio.attach(call);
radio.attach(anotherCall);
```

```python
player = Player(call)
await player.play(film)

radio = Broadcast()
await radio.play(station)
radio.attach(call)
radio.attach(another_call)
```

Both send the same events: `playing`, `paused`, `buffering`, `seeked`, `sourceChange`, `ended`, `error` and `viewers`. A broadcast adds `attached` and `detached`. With these, a control panel can always show what is on.

A call can leave a broadcast to go its own way: read `position`, then start a `Player` in that call from there.

### What is in Rust and what isn't

Rust has calls, encryption, sending, playing and the ffmpeg processes. Each language keeps its own code for commands, messages and the connection to Slyng. Its module asks that code for two things: a way into a channel, as `getAccess` does today, and whether an address may be opened.

Encoded frames never pass through JavaScript or Python, unless the bot asks to hear others or sends its own.

### Going back in a live stream

This isn't in today's code or in the trial. A player could keep the last minutes of a live stream, so that someone who stepped away can go back. The proposal is:

- `rewind: { minutes: 5 }` when playing, and off without it.
- Keep what ffmpeg reads from the source on disk, before encoding. Five minutes of a 5 Mbit/s stream are about 190 MB.
- `canSeek` is true within that time, and `seek` works as usual.
- In a `Player` it moves everyone in that call, and in a `Broadcast` every call. The bot decides who may do it.

To go back alone, without the others, the viewer's app would have to keep the stream. That is a change to the apps and not to this library.

## Threads

- One set of two threads for the whole program, however many calls there are. The trial did 25 calls with that. JavaScript and Python keep their own thread free.
- One task for each call. It owns both connections of the call, the signalling, the keys and the sockets, so no locks are needed while sending.
- One task for each player or broadcast, which reads ffmpeg and hands each frame to all its calls without copying it. Each call encrypts and packs the frame for itself.
- Events go to a queue for the language. Node gets them through a thread-safe function, Python through its `asyncio` loop. Python's lock is released while Rust works.

## When something is too slow

| Where                     | What happens                                                                                                                      |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| A call falls behind       | It skips to the next keyframe. The queue has 256 frames, about 3 seconds. Other calls don't notice                                |
| Too little upload         | str0m estimates what fits. In the full version the call sends a smaller picture, if there is one, and otherwise leaves out frames |
| The system can't send     | The packet counts as lost, and is sent again when asked for                                                                       |
| ffmpeg is too slow        | The player is `buffering`. A film waits, and a live stream continues at the present                                               |
| ffmpeg is too fast        | We stop reading the pipe, and it waits                                                                                            |
| The bot is slow to listen | The oldest sound or video from others is dropped, and never an event about the call or a player                                   |

The first, third and fifth are in the trial, and no run ever reached their limits. The others are planned.

## What stays in ffmpeg

Opening addresses and files, decoding, scaling, mixing, encoding, reading subtitles and looking at a source with ffprobe. It stays a separate program that people install, as today. That keeps its licence and its crashes out of ours, and lets people use their own build of it.

## Systems and sizes

Node's module uses Node-API 8. Python's works with every version from 3.10 on. Sizes are in MB, stripped and not compressed.

| System                           | Node | Python | Checked                                         |
| -------------------------------- | ---- | ------ | ----------------------------------------------- |
| macOS, Apple silicon             | 6.3  | 6.1    | In calls                                        |
| macOS, Intel                     | 7.7  | 7.6    | Built                                           |
| Linux x64, glibc 2.28 or newer   | 8.1  | 7.9    | Built. Node loaded it, on an emulated processor |
| Linux arm64, glibc 2.28 or newer | 6.4  | 6.2    | Built and loaded in both                        |
| Linux x64, musl                  | 8.1  | 7.9    | Built. Node loaded it, on an emulated processor |
| Linux arm64, musl                | 6.4  | 6.2    | Built and loaded in both                        |
| Windows x64                      | -    | 6.4    | Python's was built, never loaded. Node's failed |

All were built on one Mac, and nothing needed OpenSSL. Node's module for Windows failed because napi-rs wants a `libnode.dll` when it is built with the MinGW tools. According to its source, it doesn't with Microsoft's compiler, which a Windows computer on GitHub has. Until that has run, Windows is open.

For releases, GitHub Actions has a computer of its own for nearly all of these: `macos` for both Macs, `ubuntu` and `ubuntu-arm` for Linux, and `windows`. The job would be a matrix over the seven targets, with `cargo-zigbuild` for Linux to support older systems and musl. The Windows build there should use Microsoft's compiler. That job isn't written, and no build has run on GitHub.

Node gets one package for each system as an optional dependency, so people download only their own. Python gets one wheel for each. If there is none, the library should say so clearly.

### Licences

All 215 crates in the lock file can be used in an MIT package. Most are MIT or Apache-2.0, a few are ISC, BSD, Zlib or Unicode. `webpki-roots` is CDLA-Permissive-2.0, which covers its list of certificates. Two versions of `r-efi` also offer the LGPL, but only as a choice. Each package has to include the licence texts and notices, which `cargo-about` can collect.

These crates have a workspace of their own, because the other crates in `packages/rust` are AGPL. This one must never depend on them. `turn-rs` is GPL and can't be used either.

## Build plan

Each step leaves something that can be tested. TypeScript stays the default until the last one.

1. **Lost packets.** Test both versions with loss, delay and little bandwidth. Find out why three packets weren't repaired, and start a new keyframe when a viewer needs one. _Risk: ffmpeg can't be asked for a keyframe while it runs. We may need keyframes more often, or the encoder in our own process._
2. **Calls in full.** Key exchange checked against the vectors of `call-keys`, changing keys, members, the code, coming back, rights that change. _Risk: this is where small mistakes break encryption. It needs the same tests as the apps._
3. **Every way through a network.** UDP, TCP and TURN at once, and IPv6. _Risk: str0m leaves this to us, so we maintain it._
4. **Players and broadcasts.** Port the behaviour and the tests from TypeScript: retries, pausing, several sounds and pictures, subtitles, encoding only what is watched. _Risk: this is the largest part. `player.ts` alone has about 1,000 lines, most of them for special cases._
5. **Node.** Put it under the `Call`, `Player` and `Broadcast` of today, and run the same tests against both. An option chooses the version.
6. **Python.** Calls and players with `asyncio`. Commands and messages for Python are a project of their own.
7. **Releases.** The builds for all systems, each loaded and tested in a call on its own system.
8. **The switch.** Run a bot in 25 calls for a day. If nothing breaks and memory stays level, make it the default, and remove TypeScript one version later.

Going back in live streams comes after step 4.

Risks that stay:

- **str0m is young.** It changes its interface often, and few people maintain it. We pin its version, and keep everything that touches it in `peer.rs` and `call.rs`.
- **We speak LiveKit's protocol ourselves.** We already do in TypeScript. A new LiveKit server can break it, so the tests run against the version we ship.
- **LiveKit looks into VP9 to find keyframes**, which are encrypted. Chromium showed the picture, but people who join late in VP9 need a test of their own.
- **Two versions at once.** Until the switch, every fix for calls is needed twice.

Stop after step 1 if str0m can't keep a picture running where TypeScript can.

## Run the trial

It needs ffmpeg, Rust, Python and Docker.

```bash
packages/rust/slyng-bot-media/trial/build.sh
cd apps/slyng/e2e
E2E_SHIFT=19 node infra/compose.mjs up -d --wait livekit
E2E_SHIFT=19 TRIAL_RUNNERS=rust,node,python TRIAL_CALLS=1,3,25 \
  npx playwright test -c trial/playwright.config.ts
```

`TRIAL_CODECS=vp8,h264,vp9` sends several formats. `TRIAL_ONLY_TCP=1` with `TRIAL_URL` uses a LiveKit server with an open TCP port. The `typescript` runner needs `TRIAL_BOT`, the path of a bundle of `packages/ts/bot/src/voice`.
