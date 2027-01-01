/**
 * A bot in a call, run as a program of its own. It plays a test picture and a
 * tone, or SOURCE, and prints a line of JSON about what it sees and hears every
 * half second. With VERSIONS it offers those of the picture, and every sound
 * track and subtitle that SOURCE has. With CLOCK the picture and the tone say
 * how many seconds have passed, see `rewind.ts`. LIVE calls it live, and REWIND
 * is how many minutes viewers may go back. CONTROLS are the buttons it offers on
 * the picture of SOURCE, and it does what anyone presses. It takes `pause`, `resume` and
 * `seek <ms>` on its input, and leaves when that is closed.
 */

import { spawn } from 'node:child_process';
import { Call, createAudioDecoder, Player, probe } from '@slyng/bot/voice';

const { API_URL, TOKEN, CHANNEL_ID, WRONG_KEY, SOURCE, VERSIONS, TONE = '440' } = process.env;
const { CLOCK, LIVE, REWIND, CONTROLS } = process.env;
const live = { ...(LIVE && { live: true }), ...(REWIND && { rewind: Number(REWIND) }) };
const authorization = `Bot ${TOKEN}`;
const WIDTH = 64;
const HEIGHT = 36;

/** Shows the picture small and grey, to tell whether it decodes and moves. */
function watch() {
	const args = ['-loglevel', 'quiet', '-f', 'ivf', '-i', 'pipe:0', '-fps_mode', 'passthrough'];
	const raw = ['-vf', `scale=${WIDTH}:${HEIGHT}`, '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'];
	const ffmpeg = spawn('ffmpeg', [...args, ...raw], { stdio: ['pipe', 'pipe', 'ignore'] });
	const header = Buffer.alloc(32);
	header.write('DKIF');
	header.writeUInt16LE(32, 6);
	header.write('VP80', 8);
	header.writeUInt16LE(640, 12);
	header.writeUInt16LE(480, 14);
	header.writeUInt32LE(1000, 16);
	header.writeUInt32LE(1, 20);
	ffmpeg.stdin.on('error', () => {});
	ffmpeg.stdin.write(header);

	const seen = { frames: 0, moved: 0 };
	let held = Buffer.alloc(0);
	let last;
	ffmpeg.stdout.on('data', (chunk) => {
		held = Buffer.concat([held, chunk]);
		for (const size = WIDTH * HEIGHT; held.length >= size; held = held.subarray(size)) {
			const picture = Buffer.from(held.subarray(0, size));
			seen.frames++;
			if (last && !picture.equals(last)) seen.moved++;
			last = picture;
		}
	});
	let first;
	return {
		seen,
		show({ data, time }) {
			first ??= time;
			const head = Buffer.alloc(12);
			head.writeUInt32LE(data.length, 0);
			head.writeBigUInt64LE(BigInt(Math.round(time - first)), 4);
			ffmpeg.stdin.write(Buffer.concat([head, data]));
		},
		close: () => ffmpeg.kill('SIGKILL')
	};
}

let stage = 'joining';
setTimeout(() => {
	if (stage !== 'playing') console.error(`The bot is still ${stage}`, call?.members);
}, 10_000).unref();

let call;
call = await Call.join({
	channelId: CHANNEL_ID,
	media: process.env.BOT_MEDIA,
	async getAccess(publicKey, pq_key_hash) {
		// A key nobody has the other half of: what a bot without the right key is.
		const other = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
			'deriveBits'
		]);
		const raw = await crypto.subtle.exportKey('raw', other.publicKey);
		const public_key = WRONG_KEY ? Buffer.from(raw).toString('base64url') : publicKey;
		const res = await fetch(`${API_URL}/api/voice/token`, {
			method: 'POST',
			headers: { authorization, 'content-type': 'application/json' },
			body: JSON.stringify({ channel_id: CHANNEL_ID, public_key, pq_key_hash })
		});
		if (!res.ok) throw new Error(`No way in: ${res.status} ${await res.text()}`);
		return res.json();
	}
});

stage = 'connecting to the server';

/** Since the last report, for each person. */
let heard = {};
const decoders = new Map();
const screens = new Map();
call.on('audio', ({ did, source, data }) => {
	const key = `${did} ${source}`;
	if (!decoders.has(key)) decoders.set(key, createAudioDecoder());
	const [left] = decoders.get(key).decode(data);
	const now = (heard[did] ??= { packets: 0, quiet: 0, peak: 0 });
	const peak = left.reduce((max, s) => Math.max(max, Math.abs(s)), 0);
	now.packets++;
	if (peak < 0.02) now.quiet++;
	now.peak = Math.max(now.peak, peak);
});
call.on('video', (frame) => {
	if (!screens.has(frame.did)) screens.set(frame.did, watch());
	screens.get(frame.did).show(frame);
});

// Tell the server, which is how the others know to show us and our picture.
const ws = new WebSocket(`${API_URL.replace('http', 'ws')}/ws`);
const send = (op, d) => ws.send(JSON.stringify({ event: 'message', data: { op, d } }));
ws.onopen = () => send(1, { token: authorization });
await new Promise((ready) => {
	ws.onmessage = ({ data }) => {
		const { op, d } = JSON.parse(data);
		if (op !== 10) return;
		if (d.error) throw new Error(`The server doesn't know us: ${d.error}`);
		ready();
	};
});
ws.onclose = ws.onerror = (event) => console.error('The server hung up on the bot', event.code);
stage = 'starting to play';
send(7, { channel_id: CHANNEL_ID, self_mute: false, self_deaf: false });

const picture = 'testsrc2=size=1280x720:rate=30';
const player = new Player(call);
player.on('error', (error) => {
	console.error(error);
	process.exit(1);
});
player.on('control', ({ action, position }) => player[action](position));
const testCard = {
	input: [
		...['-f', 'lavfi', '-i', picture],
		...['-f', 'lavfi', '-i', `sine=frequency=${TONE}:sample_rate=48000`]
	]
};
const video = VERSIONS && JSON.parse(VERSIONS);
if (CLOCK) {
	// A square for each binary digit of the seconds, and a tone for the last four.
	const bits = Array.from({ length: 9 }, (_, i) => {
		const square = `drawbox=x=${100 + 120 * i}:y=300:w=100:h=100:t=fill:c`;
		return `${square}=black,${square}=white:enable='mod(floor(t/${2 ** i}),2)'`;
	});
	const tone = 'aevalsrc=0.4*sin(2*PI*t*(600+200*mod(floor(t)\\,16))):s=48000';
	const input = ['-re', '-f', 'lavfi', '-i', `${picture},${bits.join(',')}`];
	input.push('-re', '-f', 'lavfi', '-i', tone);
	await player.play({ input }, { allowLocal: true, video, ...live });
} else if (VERSIONS) {
	const files = { allowFiles: true };
	const { audio, subtitles } = await probe(SOURCE, files);
	const controls = CONTROLS?.split(',');
	await player.play(SOURCE, { ...files, video, audio, subtitles, controls, ...live });
} else {
	await player.play(SOURCE ?? testCard, { allowLocal: true });
}
stage = 'playing';
send(7, { channel_id: CHANNEL_ID, has_camera: false, has_screen: true });

let cpu = process.cpuUsage();
let since = performance.now();
const report = setInterval(() => {
	const used = process.cpuUsage(cpu);
	const ms = performance.now() - since;
	cpu = process.cpuUsage();
	since = performance.now();
	const seen = Object.fromEntries([...screens].map(([did, { seen }]) => [did, { ...seen }]));
	const { members, code, undecryptable } = call;
	const { state } = player;
	const load = (used.user + used.system) / 1000 / ms;
	console.log(
		JSON.stringify({ members, code: code.join(' '), undecryptable, heard, seen, load, state })
	);
	heard = {};
}, 500);

process.stdin.setEncoding('utf8').on('data', (text) => {
	for (const line of text.trim().split('\n')) {
		const [command, position] = line.split(' ');
		player[command](Number(position));
	}
});
process.stdin.on('end', async () => {
	clearInterval(report);
	await player.stop();
	call.leave();
	for (const screen of screens.values()) screen.close();
	ws.close();
	process.exit(0);
});
