---
title: Streams
description: How one stream in a call offers several video formats, sizes, sound tracks and subtitles, and how each viewer's app picks what it can play.
status: available
since: '1.4'
order: 8
spec: '0.1'
---

A streamer is a bot, or a person, who plays a video into a [call](/using/calls). A streamer can offer several versions of the picture, and each viewer's app takes the one that suits it.

- **Formats**: VP9, H.264 and VP8. H.265 waits, because hardly any browser can receive it in a call. AV1 waits, because LiveKit's client refuses it in encrypted calls.
- **Sizes**: any resolution, frame rate and bitrate the streamer chooses.
- **Sound**: several tracks, such as languages or a commentary.
- **Subtitles**: several languages, including those inside an MKV file.

If a viewer's app can't play any of the formats, Slyng says so. Nothing is converted on the server, which can't even see the picture.

## How it fits together

```mermaid
flowchart LR
    F["File or live source"] --> P["probe()"]
    P --> E1["Encoder: H.264, 1080p"]
    P --> E2["Encoder: VP9, 720p"]
    P --> A["Sound: English, Spanish"]
    P --> T["Subtitles"]
    E1 --> L["LiveKit"]
    E2 --> L
    A --> L
    T --> L
    M["Manifest"] --> L
    L -->|"H.264, English"| V1["Viewer 1"]
    L -->|"VP9, Spanish, subtitles"| V2["Viewer 2"]
```

Each version is a LiveKit track of its own. The **manifest** tells viewers what the tracks are. A viewer subscribes to one picture and one sound track, and LiveKit sends only those.

## The manifest

```json
{
	"type": "slyng.stream-manifest/0.1",
	"stream": "9f2c41d07be3a85610cf42de",
	"seq": 1,
	"live": true,
	"rewind": 5,
	"controls": ["pause", "next"],
	"video": [
		{
			"track": "stream-9f2c41d0-v1",
			"mime": "video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f",
			"width": 1920,
			"height": 1080,
			"fps": 30,
			"bitrate": 5000000
		},
		{
			"track": "stream-9f2c41d0-v2",
			"mime": "video/VP9;profile-id=0",
			"width": 1280,
			"height": 720,
			"fps": 30,
			"bitrate": 1800000
		}
	],
	"audio": [
		{ "track": "stream-9f2c41d0-a1", "language": "en", "label": "English", "kind": "main" },
		{ "track": "stream-9f2c41d0-a2", "language": "es", "label": "Español", "kind": "dub" }
	],
	"subtitles": [{ "id": "s1", "language": "en", "label": "English", "kind": "captions" }]
}
```

| Member                              | Meaning                                                                                             |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- |
| `stream`                            | At least 16 random characters. New for each stream                                                  |
| `seq`                               | Goes up with each change. A viewer MUST ignore a lower one                                          |
| `live`                              | `true` if it happens now. Left out, or anything else, means that it isn't live                      |
| `rewind`                            | For live streams, the most minutes a viewer may go back, see [below](#going-back). Optional         |
| `controls`                          | What viewers can ask for with buttons, see [below](#buttons-on-the-picture). Optional               |
| `video`, `audio`, `subtitles`       | The three groups. A viewer picks at most one from each                                              |
| `track`                             | The name of the LiveKit track, see below                                                            |
| `mime`                              | The format with its parameters, as used in WebRTC. It says exactly which variant of the codec it is |
| `width`, `height`, `fps`, `bitrate` | The most this track will have. `bitrate` is in bits per second                                      |
| `language`                          | A tag from [BCP 47](https://www.rfc-editor.org/info/bcp47), such as `pt-BR`, or `und` if unknown    |
| `kind`                              | Sound: `main`, `dub`, `commentary` or `description`. Subtitles: `subtitles`, `captions` or `forced` |

Track names start with `stream-`, then 8 characters of the stream's ID, then `-v` or `-a` with a number. From the first part, an app knows that there is a manifest to wait for. A name MUST NOT say anything about the content, since LiveKit sees it. Pictures have the LiveKit source `SCREEN_SHARE`, and sound has `SCREEN_SHARE_AUDIO`.

The first sound track is for everybody who hasn't chosen one. Subtitles are off until somebody turns them on.

Sound is Opus with 48 kHz, in one or two channels. Pictures of one stream MUST show the same thing at the same time and have the same shape.

Labels come from the streamer. An app MUST show them as text, cut them at 100 characters, and MUST NOT treat them as HTML or as links.

### Sending it

The server passes the manifest on, and MUST NOT be able to read or change it. It is encrypted with the streamer's current [media key](/specs/call-keys), through a separate key made with HKDF, SHA-256, an empty salt, and the `info` `slyng stream v1`. The cipher is AES-256-GCM with a random nonce of 12 bytes. The additional data is the topic, the channel ID and the sender's DID, joined with newlines.

A message is one byte with the key index (`epoch` modulo 16), the nonce, and the ciphertext with its tag. It is a reliable LiveKit data message with one of these topics:

| Topic                  | From     | Content                                                          |
| ---------------------- | -------- | ---------------------------------------------------------------- |
| `slyng.stream`         | Streamer | A manifest, or `{"type": "slyng.stream-end/0.1", "stream": "…"}` |
| `slyng.stream.ask`     | Viewer   | One byte that means "send me the manifest". Not encrypted        |
| `slyng.stream.want`    | Viewer   | Which subtitles they want, or none                               |
| `slyng.stream.text`    | Streamer | The subtitles to show now                                        |
| `slyng.stream.state`   | Streamer | Whether it plays, and where it is                                |
| `slyng.stream.control` | Viewer   | A button they pressed                                            |

- A streamer sends the manifest to everyone when it starts and when it changes, and to whoever asks.
- A viewer who sees tracks of a stream without having their manifest asks for it, once a second. This also covers people who join later, and those who didn't have the key when it was sent.
- What viewers want or press is encrypted the same way, with the viewer's own media key, and sent only to the streamer. The viewer sends again which subtitles they want, every second until there is an answer. A button counts once.
- A viewer MUST only accept a manifest from the participant whose tracks it describes, and MUST ignore one for a stream that has ended. The server could send an old message again.
- A manifest MUST fit in 15 KB, with at most 8 pictures, 16 sound tracks and 32 subtitles.

## Choosing a picture

The app does this when a stream starts, when the manifest changes, and when the viewer picks something in the menu:

1. **Leave out what can't be played.** Compare each `mime` with `RTCRtpReceiver.getCapabilities('video')`. The codec has to be there with a matching profile. Leave out formats that the encryption in this app can't handle.
2. **Ask how well it plays.** Call `navigator.mediaCapabilities.decodingInfo()` with the type `webrtc` and the size, bitrate and frame rate. Leave out what isn't `supported`. If the browser can't answer, go on without this step.
3. **Respect the viewer.** If they chose a format or a size, keep only those that fit. If nothing is left, tell them and go back to Auto.
4. **Look at the space and the connection.** Prefer pictures that play `smooth`. Among those, take the smallest that is about as wide as the video on the screen (90% is enough), or the largest there is. Leave out those with a `bitrate` that turned out to be too much for the connection, unless it is the lowest.
5. **Break ties** by the lower bitrate, then by the order in the manifest.

The connection is too slow if LiveKit paused the track, or if more than 8% of the packets were lost or of the pictures dropped, for two seconds in a row. Then the app takes a version with a lower bitrate.

```typescript
const playable = [];
for (const video of manifest.video) {
	if (!fitsCapabilities(video.mime, RTCRtpReceiver.getCapabilities('video'))) continue;
	const { width, height, bitrate, fps: framerate } = video;
	const info = await navigator.mediaCapabilities.decodingInfo({
		type: 'webrtc',
		video: { contentType: video.mime, width, height, bitrate, framerate }
	});
	if (info.supported) playable.push({ ...video, ...info });
}
```

A browser can be wrong about itself. If the key is there and data arrives, but no picture was decoded within 5 seconds, the app MUST leave this format out for the rest of the call and choose again.

**If nothing is left**, the app shows: "Your app can't play any of the formats of this stream." The sound still plays, and the menu lists the formats that were offered. The app MUST NOT show a black picture without saying why.

### Changing over

To switch, subscribe to the new track, wait for its first picture, then leave the old one. Go down quickly when pictures are dropped or the connection gets worse. Go up only after 10 calm seconds, and wait longer each time it didn't work.

A new viewer sees nothing until the next keyframe. Streamers SHOULD send one at least every 2 seconds.

## Only what you watch is sent

- Apps MUST NOT subscribe to the tracks of a stream by themselves. They connect without LiveKit's automatic subscriptions, wait for the manifest, choose, and then subscribe.
- A viewer downloads one picture, one sound track, and a few subtitles. Ten more versions in the manifest cost them nothing.
- If the picture isn't shown anywhere for 5 seconds, the app stops it and keeps the sound.
- Bots listen to the first picture and sound track of another bot's stream.
- The streamer uploads **every** version that somebody watches. LiveKit passes each on to all of its viewers.

## What viewers can choose

| Menu          | Choices                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------ |
| **Quality**   | Auto, or one of the sizes, such as "1080p, 30 fps"                                         |
| **Display**   | Fit shows everything with bars, Fill cuts off the edges, Stretch changes the shape         |
| **Format**    | Auto, or one of the formats. Those that the app can't play are greyed out, with the reason |
| **Sound**     | One of the tracks, and the volume                                                          |
| **Subtitles** | Off, or one of the languages                                                               |

The app remembers all of these until the call ends, also for other streams. A choice of format or size that the next stream doesn't have falls back to Auto.

## Subtitles

The streamer keeps the times and sends each text at the moment it has to appear, only to those who want this language:

```json
{
	"type": "slyng.stream-text/0.1",
	"stream": "9f2c41d07be3a85610cf42de",
	"seq": 218,
	"subtitles": "s1",
	"text": "Where were you?"
}
```

- The app shows `text` until the next message. An empty text shows nothing.
- `seq` goes up with each message. Older messages are ignored.
- When someone turns subtitles on, they get what is on at that moment, or an empty text.
- Text and picture take about the same time to a viewer, so they meet to within a fraction of a second. Pausing and jumping need nothing special.
- `text` is plain text with line breaks, at most 500 characters. Apps MUST NOT read it as HTML. Colours, fonts and positions are lost.

Subtitles in a file can also be pictures, as on DVDs and Blu-rays. They can't be sent as text. A streamer can draw them into the video for everybody, or leave them out.

## Going back

A viewer can go back in a live stream without the streamer or anyone else noticing. Their app keeps what it received and plays it again. Nothing is sent for it.

- An app MUST offer this only if `live` is `true`. Everything else is watched together, and only the streamer can jump in it.
- `rewind` is a number of minutes, and can be a fraction. `0` means not at all. Without it, the viewer's own setting counts. With it, the lower of the two does. An app MUST take anything that isn't a number above 0 as `0`.
- A streamer SHOULD leave out both for what isn't live. `rewind` means nothing without `live`.
- Apps and bots that don't know the two members ignore them, as they do with any other.
- An app MUST keep the frames in memory only, and MUST forget them when the stream ends, the viewer leaves the call, or a moderator deafens the viewer.
- It is a wish of the streamer, not a protection. Whoever can see a stream can keep it.

Slyng's app copies each frame after it was decrypted and before it goes to the decoder, still encoded. It begins and cuts at keyframes, which streamers send every two seconds. When the viewer changes to another version, what was kept of the earlier one stays. Sound, picture and subtitles go by the time they were played live.

A shared screen has no manifest. A person who lets others go back in it gives its tracks the LiveKit name `screen_share_rewind` instead of the usual one, and their app sends a keyframe every four seconds.

## Buttons on the picture

A streamer can offer buttons in the manifest. `controls` is a list of `pause`, `seek`, `next` and `previous`, and `pause` is for going on as well. An app MUST ignore anything else in it, and MUST NOT show a button that isn't offered.

The streamer then says where it is:

```json
{
	"type": "slyng.stream-state/0.1",
	"stream": "9f2c41d07be3a85610cf42de",
	"seq": 219,
	"state": "playing",
	"position": 754000,
	"duration": 5400000
}
```

- `state` is `playing`, `paused` or `buffering`. `position` and `duration` are in milliseconds. `duration` is `null` if there is none or it isn't known, and then nobody can jump.
- It goes to everyone when something changes and every 10 seconds, and to whoever asks for the manifest. A streamer that offers no buttons doesn't send it.
- `seq` goes up with each message. Older messages are ignored.
- Between two messages, the app counts on by itself while the state is `playing`.

When a viewer presses a button, their app sends this to the streamer and to nobody else:

```json
{
	"type": "slyng.stream-control/0.1",
	"stream": "9f2c41d07be3a85610cf42de",
	"action": "seek",
	"position": 784000
}
```

- `action` is `pause`, `resume`, `seek`, `next` or `previous`. Only `seek` has a `position`, in milliseconds.
- It is a question. The streamer decides whether this person may, and does nothing if not. There is no answer except the next state or another stream.
- An app MUST show what the streamer says, not what was pressed. It SHOULD show that it waits, and stop waiting after 5 seconds.
- A streamer MUST ignore what it doesn't offer, what is for another stream, and positions that make no sense. It MUST limit how much one viewer can press. `@slyng/bot` takes 10 presses in 5 seconds.
- While a viewer can [go back](#going-back) by themselves, the app shows that bar and not these buttons.
- Apps and bots that don't know any of this ignore it.

## For streamers

### Look first: probe()

`@slyng/bot` has a function that says what is in a file, using ffmpeg:

```typescript
const media = await probe('film.mkv', { allowFiles: true });
// media.video      [{ index: 0, codec: 'h264', width: 1920, height: 1080, fps: 24 }]
// media.audio      [{ index: 1, codec: 'aac', language: 'en', channels: 6 }, …]
// media.subtitles  [{ index: 3, codec: 'subrip', language: 'es', text: true }, …]

await call.player.play('film.mkv', {
	allowFiles: true,
	video: [
		{ codec: 'h264', height: 1080, fps: 30, bitrate: 5_000_000 },
		{ codec: 'vp9', height: 720, fps: 30, bitrate: 1_800_000 }
	],
	audio: media.audio,
	subtitles: [...media.subtitles.filter((s) => s.text), { source: 'film.pt.srt', language: 'pt' }]
});
```

Subtitles come from the file itself or from an `.srt` or `.vtt` file of their own. The [rules for addresses](/bots/voice-and-video) apply to `probe()` and to subtitle files as they do to `play()`, because they open the same files and links.

### What it costs

Each picture in the manifest is encoded separately. Two formats in two sizes are four encoders running at once, and up to four uploads. For a small server at home that is a lot.

- Start with **one H.264 or VP8 version** that most apps can play, and add others when you see a need.
- The library encodes with `libx264`, `libvpx-vp9` and `libvpx`, on the processor. It doesn't use the encoders in graphics chips.
- If a version takes more time than there is, it leaves out pictures. The others go on.
- A streamer SHOULD stop encoding a version that nobody watches, once LiveKit reports that. It MUST start with all of them, because LiveKit only announces a track that has sent something. Sound tracks are always encoded, which costs little.

### People who stream

A person can share their screen or a video file from their computer, and chooses its quality and frame rate. The browser encodes it, as one stream without a manifest and with the usual LiveKit track names. Viewers can choose Display and the volume. Browsers don't give access to a file's other sound tracks and subtitles, so people have fewer choices here than bots.

Sharing a file needs `captureStream()` with sound, which Chromium has. Slyng leaves out the button elsewhere.

## Encryption

- All pictures and sound use the streamer's media key, as described in [Call keys](/specs/call-keys). Manifest and subtitles use the key made from it.
- When someone joins or leaves, the key changes for all of them at once.
- LiveKit still sees how many tracks there are, their format, size and bitrate, who watches which, and how large each message is. From that, someone could guess what is being watched.
- VP9 is encrypted as a whole. VP8 leaves 10 bytes of a keyframe readable, and 3 of any other frame. H.264 leaves everything up to the first two bytes of the first slice, and the rest is escaped as H.264 requires, so that no start code appears in it.
- In H.264, browsers read the byte after those two before they decrypt it, and refuse a keyframe if it seems to need settings they don't have. A streamer whose picture parameter set has the number 0 SHOULD encrypt a keyframe again with a new nonce until the highest bit of the first encrypted byte is 1.
- Everyone in the call has the streamer's media key. A person in the call who works together with the server could forge a manifest. The same is true for sound and video today.

## Errors

| Code                 | When                                      |
| -------------------- | ----------------------------------------- |
| `encoder_missing`    | This ffmpeg can't make one of the formats |
| `too_many_tracks`    | More than the limits above                |
| `subtitles_not_text` | These subtitles are pictures              |

These are for the streamer. An app that gets no valid manifest shows no picture and keeps asking.

## Open questions

- Should the manifest be signed with the streamer's identity key as well, so that others in the call can't forge it?
- Could a file that is already H.264 be sent without encoding it again? It would save nearly all the work, but many files use features that WebRTC can't play.
- Encoders in graphics chips would save a lot of work. Which ones can be trusted to start and to keep up?

## Changes

- **0.1**: first version. `live` and `rewind` were added later, and both are optional. So were `controls`, `slyng.stream.state` and `slyng.stream.control`.
