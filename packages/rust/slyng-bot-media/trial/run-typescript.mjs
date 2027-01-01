// The same calls with today's TypeScript code: packages/ts/bot/src/voice, bundled
// into the file TRIAL_BOT. The frames come from files made beforehand, so that only encrypting, cutting
// and sending is compared, which is what the Rust does for every call.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { Call } = await import(process.env.TRIAL_BOT);
const plan = JSON.parse(process.argv[2]);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const dir = mkdtempSync(join(tmpdir(), "slyng-trial-"));
const [video, audio] = [join(dir, "v.ivf"), join(dir, "a.ogg")];
const seconds = 20;
execFileSync("ffmpeg", [
  ...[
    "-loglevel",
    "error",
    "-nostdin",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=1280x720:rate=30",
  ],
  ...[
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000",
    "-t",
    `${seconds}`,
  ],
  ...[
    "-map",
    "0:v",
    "-c:v",
    "libvpx",
    "-deadline",
    "realtime",
    "-cpu-used",
    "8",
    "-threads",
    "4",
  ],
  ...[
    "-lag-in-frames",
    "0",
    "-auto-alt-ref",
    "0",
    "-error-resilient",
    "1",
    "-g",
    "60",
  ],
  ...[
    "-b:v",
    `${plan.bitrate}`,
    "-maxrate",
    `${plan.bitrate}`,
    "-bufsize",
    `${plan.bitrate}`,
  ],
  ...["-pix_fmt", "yuv420p", "-t", `${seconds}`, video],
  ...[
    "-map",
    "1:a",
    "-c:a",
    "libopus",
    "-b:a",
    "96k",
    "-ac",
    "2",
    "-t",
    `${seconds}`,
    audio,
  ],
]);

const pictures = [];
const ivf = readFileSync(video);
for (let at = 32; at < ivf.length; ) {
  const length = ivf.readUInt32LE(at);
  pictures.push(ivf.subarray(at + 12, at + 12 + length));
  at += 12 + length;
}
const sounds = [];
const ogg = readFileSync(audio);
let held = [];
for (let at = 0; at < ogg.length; ) {
  const lengths = ogg.subarray(at + 27, at + 27 + ogg[at + 26]);
  at += 27 + lengths.length;
  for (const length of lengths) {
    held.push(ogg.subarray(at, at + length));
    at += length;
    if (length === 255) continue;
    sounds.push(Buffer.concat(held));
    held = [];
  }
}
sounds.splice(0, 2);

const outputs = [];
const calls = [];
for (const { token, room } of plan.calls) {
  const getAccess = async () => ({ url: plan.url, token });
  const call = await Call.join({ channelId: room, getAccess });
  if (process.env.TRIAL_KEYS) {
    // Ours are made up inside; the viewer knows the one of the plan.
    const { key, index } = plan.calls[calls.length];
    call.crypto.setOwnKey({ epoch: index, bytes: Uint8Array.from(key) });
    call.crypto.setOwnKey = () => {};
  }
  calls.push(call);
  const size = { width: 1280, height: 720, bitrate: plan.bitrate };
  outputs.push([
    await call.publishVideo({ ...size, name: "v0" }),
    await call.publishAudio({ name: "a0" }),
  ]);
}
const start = performance.now();
let [picture, sound, frames, lateMs] = [0, 0, 0, 0];
const timer = setInterval(() => {
  const now = performance.now() - start;
  for (; (picture * 1000) / 30 <= now; picture++, frames++) {
    lateMs = Math.max(lateMs, now - (picture * 1000) / 30);
    for (const [out] of outputs)
      out.write(pictures[picture % pictures.length], (picture * 1000) / 30);
  }
  for (; sound * 20 <= now; sound++) {
    for (const [, out] of outputs)
      out.write(sounds[sound % sounds.length], sound * 20);
  }
}, 5);
await wait(3000);
let cpu = process.cpuUsage();
let since = performance.now();
while (performance.now() - start < plan.seconds * 1000) {
  await wait(2000);
  const { user, system } = process.cpuUsage(cpu);
  const load = (user + system) / 10 / (performance.now() - since);
  [cpu, since] = [process.cpuUsage(), performance.now()];
  const stats = calls.map((c) => ({
    connected: c.isConnected,
    closed: null,
    frames: frames + sound,
    lateMs,
  }));
  console.log(
    JSON.stringify({
      load,
      memory: process.memoryUsage.rss() / 1e6,
      calls: stats,
    }),
  );
}
clearInterval(timer);
for (const call of calls) call.leave();
await wait(500);
process.exit(0);
