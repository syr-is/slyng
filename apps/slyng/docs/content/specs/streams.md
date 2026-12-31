---
title: Streams
description: How one stream in a call offers several video formats, sizes, sound tracks and subtitles, and how each viewer's app picks what it can play.
status: planned
since: '1.4'
order: 8
spec: '0.1'
---

A streamer is a bot, or a person, who plays a video into a [call](/using/calls). Today a bot sends one picture in the VP8 format and one sound track, and everybody gets the same. With this specification a streamer can offer several versions, and each viewer's app takes the one that suits it.

- **Formats**: VP9, H.264, H.265 and VP8. AV1 comes later, because LiveKit's client refuses it in encrypted calls.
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
	"stream": "c3RyZWFtLTAwMDAwMDAx",
	"seq": 1,
	"title": "Film night",
	"live": false,
	"duration_ms": 5400000,
	"video": [
		{
			"track": "v1",
			"mime": "video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e02a",
			"width": 1920,
			"height": 1080,
			"fps": 30,
			"bitrate": 5000000
		},
		{
			"track": "v2",
			"mime": "video/VP9;profile-id=0",
			"width": 1280,
			"height": 720,
			"fps": 30,
			"bitrate": 1800000
		}
	],
	"audio": [
		{ "track": "a1", "language": "en", "label": "English", "kind": "main", "bitrate": 128000 },
		{ "track": "a2", "language": "es", "label": "Español", "kind": "dub", "bitrate": 128000 }
	],
	"subtitles": [{ "id": "s1", "language": "en", "label": "English", "kind": "captions" }],
	"defaults": { "audio": "a1", "subtitles": null }
}
```

| Member                              | Meaning                                                                                             |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- |
| `stream`                            | At least 16 random characters. New for each stream                                                  |
| `seq`                               | Goes up with each change. A viewer MUST ignore a lower one                                          |
| `video`, `audio`, `subtitles`       | The three groups. A viewer picks at most one from each                                              |
| `track`                             | The name of the LiveKit track. It MUST NOT say anything about the content, since LiveKit sees it    |
| `mime`                              | The format with its parameters, as used in WebRTC. It says exactly which variant of the codec it is |
| `width`, `height`, `fps`, `bitrate` | The most this track will have. `bitrate` is in bits per second                                      |
| `language`                          | A tag from [BCP 47](https://www.rfc-editor.org/info/bcp47), such as `pt-BR`, or `und` if unknown    |
| `kind`                              | Sound: `main`, `dub`, `commentary` or `description`. Subtitles: `subtitles`, `captions` or `forced` |

Sound is Opus with 48 kHz, in one or two channels. Pictures of one stream MUST show the same thing at the same time and have the same shape.

Titles and labels come from the streamer. An app MUST show them as text, cut them at 100 characters, and MUST NOT treat them as HTML or as links.

### Sending it

The server passes the manifest on, and MUST NOT be able to read or change it. It is encrypted with the streamer's current [media key](/specs/call-keys), through a separate key made with HKDF, SHA-256, an empty salt, and the `info` `slyng stream v1`. The cipher is AES-256-GCM with a random nonce of 12 bytes. The additional data is the topic, the channel ID and the sender's DID, joined with newlines.

A message is one byte with the key index (`epoch` modulo 16), the nonce, and the ciphertext with its tag. It is a reliable LiveKit data message with one of these topics:

| Topic                | From     | Content                                                          |
| -------------------- | -------- | ---------------------------------------------------------------- |
| `slyng.stream`       | Streamer | A manifest, or `{"type": "slyng.stream-end/0.1", "stream": "…"}` |
| `slyng.stream.ask`   | Viewer   | "Send me the manifest"                                           |
| `slyng.stream.want`  | Viewer   | Which subtitles they want, or none                               |
| `slyng.stream.cues`  | Streamer | Subtitles                                                        |
| `slyng.stream.clock` | Streamer | Where the stream is                                              |

- A streamer sends the manifest to everyone when it starts and when it changes, and to each person who joins, after they've been sent the key.
- Messages from viewers are encrypted the same way, with the viewer's own media key, and sent only to the streamer.
- A viewer MUST only accept a manifest for tracks of the participant who sent it, and MUST ignore one for a stream that has ended. The server could send an old message again.
- A manifest MUST fit in 15 KB, with at most 8 pictures, 16 sound tracks and 32 subtitles.

## Choosing a picture

The app does this when a stream starts, when the manifest changes, and when the viewer picks something in the menu:

1. **Leave out what can't be played.** Compare each `mime` with `RTCRtpReceiver.getCapabilities('video')`. The codec has to be there with a matching profile. Leave out formats that the encryption in this app can't handle.
2. **Ask how well it plays.** Call `navigator.mediaCapabilities.decodingInfo()` with the type `webrtc` and the size, bitrate and frame rate. Leave out what isn't `supported`. If the browser can't answer, go on without this step.
3. **Respect the viewer.** If they chose a format or a size, keep only those that fit. If nothing is left, tell them and go back to Auto.
4. **Look at the space and the connection.** Prefer pictures that play `smooth`. Among those, take the smallest that is at least as large as the video on the screen, or the largest there is. Its `bitrate` SHOULD be below 80% of what the connection seems to carry. If none is, take the one with the lowest bitrate.
5. **Break ties** by `powerEfficient`, then by the lower bitrate, then by the order in the manifest.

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

**If nothing is left**, the app shows: "Your app can't play any of the formats of this stream." The sound still plays, and the message lists the formats that were offered. The app MUST NOT show a black picture without saying why.

### Changing over

To switch, subscribe to the new track, wait for its first picture, then leave the old one. In Auto, go down quickly when pictures are dropped or the connection gets worse. Go up only after 10 calm seconds.

A new viewer sees nothing until the next keyframe. Streamers SHOULD send one at least every 2 seconds, or make one when LiveKit asks for it.

## Only what you watch is sent

- Apps MUST NOT subscribe to the tracks of a stream by themselves. They wait for the manifest, choose, and then subscribe.
- A viewer downloads one picture, one sound track, and a few subtitles. Ten more versions in the manifest cost them nothing.
- If the stream is hidden, the app SHOULD stop the picture and keep the sound.
- The streamer uploads **every** version that somebody watches. LiveKit passes each on to all of its viewers.

## What viewers can choose

| Menu          | Choices                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------ |
| **Quality**   | Auto, or one of the sizes, such as "1080p, 30 fps"                                         |
| **Display**   | Fit shows everything with bars, Fill cuts off the edges, Stretch changes the shape         |
| **Format**    | Auto, or one of the formats. Those that the app can't play are greyed out, with the reason |
| **Sound**     | One of the tracks, and the volume                                                          |
| **Subtitles** | Off, or one of the languages                                                               |

The app remembers Display and the preferred languages. A choice of format or size counts for this stream only.

## Subtitles

Subtitles are text with a time. The streamer sends them a little early, only to those who want them, in their language:

```json
{
	"type": "slyng.stream-cues/0.1",
	"stream": "c3RyZWFtLTAwMDAwMDAx",
	"run": 1,
	"subtitles": "s1",
	"cues": [{ "id": "218", "start_ms": 754200, "end_ms": 757000, "text": "Where were you?" }]
}
```

The clock says where the stream is. The streamer sends it to everyone once a second, and at once after a pause or a jump:

```json
{
	"type": "slyng.stream-clock/0.1",
	"stream": "c3RyZWFtLTAwMDAwMDAx",
	"run": 1,
	"position_ms": 753000,
	"playing": true
}
```

- `run` goes up with every jump. Cues of an earlier run are thrown away.
- Cues SHOULD arrive between 2 and 15 seconds early. When someone turns subtitles on, they get the current cue too.
- The app adds the delay of its own video playback to the clock, so that text and picture meet. This is good to a fraction of a second, which is enough for reading.
- `text` is plain text with line breaks, at most 500 characters. Apps MUST NOT read it as HTML. Colours, fonts and positions are lost.
- One message holds at most 15 KB.

Subtitles in a file can also be pictures, as on DVDs and Blu-rays. They can't be sent as text. A streamer can draw them into the video for everybody, or leave them out.

## For streamers

### Look first: probe()

`@slyng/bot` gets a function that says what is in a file, using ffmpeg:

```typescript
const media = await probe('film.mkv');
// media.video      [{ index: 0, codec: 'h264', width: 1920, height: 1080, fps: 24 }]
// media.audio      [{ index: 1, codec: 'aac', language: 'en', channels: 6 }, …]
// media.subtitles  [{ index: 3, codec: 'subrip', language: 'es', text: true }, …]

await call.player.play('film.mkv', {
	video: [
		{ codec: 'h264', height: 1080, fps: 30, bitrate: 5_000_000 },
		{ codec: 'vp9', height: 720, fps: 30, bitrate: 1_800_000 }
	],
	audio: media.audio,
	subtitles: media.subtitles.filter((s) => s.text)
});
```

The names can still change. The [rules for addresses](/bots/voice-and-video) apply to `probe()` as they do to `play()`, because it opens the same files and links.

### What it costs

Each picture in the manifest is encoded separately. Two formats in two sizes are four encoders running at once, and up to four uploads. For a small server at home that is a lot.

- Start with **one H.264 or VP8 version** that most apps can play, and add others when you see a need.
- Encoders in graphics chips save a lot of work: VideoToolbox on a Mac, NVENC on Nvidia, Quick Sync on Intel, and VA-API on Linux. Which formats they make depends on the chip.
- The library MUST try an encoder with a few pictures before it uses it. ffmpeg lists encoders that the computer doesn't have the hardware for.
- If a hardware encoder fails, the library falls back to software and says so. If that is too slow, it drops the version and sends a new manifest.
- A streamer SHOULD stop encoding a version that nobody watches, once LiveKit reports that.

### People who stream

The app of a person who plays a video uses the encoders of their browser. It offers what `RTCRtpSender.getCapabilities('video')` lists, and starts with one version. Browsers rarely give access to a file's other sound tracks and subtitles, so people will have fewer choices than bots there.

## Encryption

- All pictures and sound use the streamer's media key, as described in [Call keys](/specs/call-keys). Manifest, clock and subtitles use the key made from it.
- When someone joins or leaves, the key changes for all of them at once.
- LiveKit still sees how many tracks there are, their format, size and bitrate, who watches which, and how large each message is. From that, someone could guess what is being watched.
- H.264 and H.265 leave a few more bytes readable than VP9 does, because LiveKit has to find the keyframes in them.
- Everyone in the call has the streamer's media key. A person in the call who works together with the server could forge a manifest. The same is true for sound and video today.

## Errors

| Code                 | Who sees it | When                                                          |
| -------------------- | ----------- | ------------------------------------------------------------- |
| `no_playable_format` | Viewer      | None of the formats works in this app                         |
| `format_failed`      | Viewer      | A format should have worked and didn't. The app tries another |
| `manifest_missing`   | Viewer      | No manifest within 5 seconds, after asking for it twice       |
| `invalid_manifest`   | Viewer      | It doesn't open, or breaks a rule on this page                |
| `encoder_missing`    | Streamer    | ffmpeg can't make this format on this computer                |
| `encoder_too_slow`   | Streamer    | Encoding can't keep up with the stream                        |
| `too_many_tracks`    | Streamer    | More than the limits above                                    |
| `subtitles_not_text` | Streamer    | These subtitles are pictures                                  |

## Open questions

- Apps before 1.4 don't know the manifest. They subscribe to everything, and show one picture. Should a stream send only one version while such an app is in the call?
- Should the manifest be signed with the streamer's identity key as well, so that others in the call can't forge it?
- Is H.265 worth it? Few browsers play it, and those that do need the right hardware.
- Could a file that is already H.264 be sent without encoding it again? It would save nearly all the work, but many files use features that WebRTC can't play.
- How close do subtitles have to be, and is a clock message once a second enough?

## Changes

- **0.1**: first version.
