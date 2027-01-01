import { execFile, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createSocket, type Socket } from 'node:dgram';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { picture, tones } from '../lib/call-bot';
import { apiEnv } from '../lib/env';

const CRATE = fileURLToPath(new URL('../../../../packages/rust/slyng-bot-media/', import.meta.url));
/** Each joins the calls of a plan and prints the same lines about it. */
const RUNNERS: Record<string, string[]> = {
	rust: [join(CRATE, 'target/release/trial')],
	node: [process.execPath, join(CRATE, 'trial/run.mjs')],
	python: [join(CRATE, '.tools/venv/bin/python'), join(CRATE, 'trial/run.py')],
	typescript: [process.execPath, join(CRATE, 'trial/run-typescript.mjs')]
};
const url = process.env.TRIAL_URL ?? String(apiEnv.LIVEKIT_PUBLIC_URL);
const SECONDS = Number(process.env.TRIAL_SECONDS ?? 32);

interface Line {
	load: number;
	memory: number;
	calls: Record<string, number | boolean | string | null>[];
}

/** The most or least of something over all calls. */
const over = (line: Line, pick: (...n: number[]) => number, name: string) =>
	pick(...line.calls.map((call) => Number(call[name] ?? 0)));

function summary(line: Line) {
	const most = Object.fromEntries(
		['lateMs', 'skipped', 'dropped', 'nacks', 'loss', 'rttMs', 'keyframeRequests', 'unheard'].map(
			(name) => [name, over(line, Math.max, name)]
		)
	);
	const least = Object.fromEntries(
		['frames', 'heard', 'messages', 'estimate'].map((name) => [name, over(line, Math.min, name)])
	);
	const connected = line.calls.filter((c) => c.connected && !c.closed).length;
	const closed = [...new Set(line.calls.flatMap((c) => c.closed ?? []))];
	return {
		memory: Math.round(line.memory),
		connected,
		closed,
		most,
		least,
		protocol: line.calls[0].protocol
	};
}

function token(room: string, identity: string, more = {}) {
	const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
	const now = Math.floor(Date.now() / 1000);
	const video = { room, roomJoin: true, canPublish: true, canSubscribe: true, ...more };
	const claims = {
		iss: apiEnv.LIVEKIT_API_KEY,
		sub: identity,
		nbf: now - 10,
		exp: now + 600,
		video
	};
	const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}`;
	const secret = String(apiEnv.LIVEKIT_API_SECRET);
	return `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`;
}

/** Tracks of each room according to the server itself. */
async function tracksOnServer(rooms: string[]) {
	const counts = await Promise.all(
		rooms.map(async (room) => {
			const res = await fetch(
				`${url.replace('ws', 'http')}/twirp/livekit.RoomService/ListParticipants`,
				{
					method: 'POST',
					headers: {
						authorization: `Bearer ${token(room, 'admin', { roomAdmin: true })}`,
						'content-type': 'application/json'
					},
					body: JSON.stringify({ room })
				}
			);
			const { participants = [] } = await res.json();
			const bot = participants.find((p: { identity: string }) => p.identity === 'bot');
			return bot?.state === 'ACTIVE' ? (bot.tracks?.length ?? 0) : 0;
		})
	);
	return counts;
}

/** Packets the server has received, from its container. */
async function serverLoad() {
	const name = `slyng-e2e${process.env.E2E_SHIFT ?? ''}-livekit-1`;
	const { stdout } = await promisify(execFile)('docker', [
		...['stats', '--no-stream', '--format', '{{.CPUPerc}} {{.MemUsage}} {{.NetIO}}', name]
	]);
	return stdout.trim();
}

/**
 * Stands between LiveKit and everyone else, and loses some of what a bot sends.
 * `TRIAL_LOSSY` is `where we listen:where LiveKit is`, and `TRIAL_LOSS` the percentage.
 */
const [NEAR, FAR] = (process.env.TRIAL_LOSSY ?? '').split(':').map(Number);
const LOSS = Number(process.env.TRIAL_LOSS ?? 0);
const lost = { sent: 0, lost: 0 };
const sockets: Socket[] = [];
test.beforeAll(() => {
	if (!NEAR) return;
	// The same ones each time.
	let state = 42;
	const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
	const near = createSocket('udp4');
	sockets.push(near);
	const ways = new Map<number, { far: Socket; big: number }>();
	near.on('message', (packet, from) => {
		let way = ways.get(from.port);
		if (!way) {
			const far = createSocket('udp4');
			far.on('message', (answer) => near.send(answer, from.port, '127.0.0.1'));
			sockets.push(far);
			ways.set(from.port, (way = { far, big: 0 }));
		}
		// Only whoever sends pictures is the bot.
		if (packet.length > 800) way.big++;
		if (way.big > 50 && packet.length > 100) {
			lost.sent++;
			if (random() * 100 < LOSS) return void lost.lost++;
		}
		way.far.send(packet, FAR, '127.0.0.1');
	});
	near.bind(NEAR, '127.0.0.1');
});
test.beforeEach(() => void Object.assign(lost, { sent: 0, lost: 0 }));
test.afterAll(() => sockets.forEach((socket) => socket.close()));

const site = createServer(async (req, res) => {
	const dist = dirname(createRequire(import.meta.url).resolve('livekit-client'));
	const name = /livekit-client[\w.]*\.js$/.exec(req.url ?? '')?.[0];
	res.setHeader('content-type', name ? 'text/javascript' : 'text/html');
	res.end(
		name ? await readFile(join(dist, name)) : '<script src="/livekit-client.umd.js"></script>'
	);
});
let origin = '';
test.beforeAll(async () => {
	await new Promise<void>((done) => site.listen(0, 'localhost', done));
	origin = `http://localhost:${(site.address() as { port: number }).port}`;
});
test.afterAll(() => void site.close());

/** LiveKit's own client, with keys set up as in `call-encryption.svelte.ts`. */
async function watch(
	browser: Browser,
	room: string,
	keys: { bot: number[]; own: number[] },
	index: number
) {
	const page = await browser.newPage();
	page.on('pageerror', (error) => console.log('page:', error.message));
	await page.goto(origin);
	await page.evaluate(
		async ([url, token, keys, index]) => {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const { Room, BaseKeyProvider } = (window as any).LivekitClient;
			class Keys extends BaseKeyProvider {
				constructor() {
					super({ ratchetWindowSize: 0, failureTolerance: -1, keyringSize: 16, keySize: 256 });
				}
				async set(who: string, bytes: number[]) {
					const use: KeyUsage[] = ['deriveBits', 'deriveKey'];
					const raw = new Uint8Array(bytes);
					const key = await crypto.subtle.importKey('raw', raw, 'HKDF', false, use);
					this.onSetEncryptionKey(key, who, index);
				}
				getLatestManuallySetKeyIndex() {
					return index;
				}
			}
			const keyProvider = new Keys();
			const worker = new Worker('/livekit-client.e2ee.worker.js');
			const room = new Room({ e2ee: { keyProvider, worker } });
			const seen = { messages: 0, errors: [] as string[] };
			room.on('trackSubscribed', (track: { attach(): HTMLMediaElement }) => {
				const el = track.attach();
				document.body.append(el);
				// `picture` leaves out the muted ones, which are people's own.
				el.addEventListener('playing', () => (el.muted = false));
			});
			room.on('dataReceived', () => {
				seen.messages++;
				void room.localParticipant.publishData(new Uint8Array([1]), { reliable: true });
			});
			room.on('encryptionError', (error: Error) => seen.errors.push(error.message));
			await keyProvider.set('bot', keys.bot);
			await keyProvider.set('viewer', keys.own);
			await room.setE2EEEnabled(true);
			await room.connect(url, token);
			await room.localParticipant.setMicrophoneEnabled(true);
			Object.assign(window, { room, seen });
		},
		[url, token(room, 'viewer'), keys, index] as const
	);
	return page;
}

const received = (page: Page) =>
	page.evaluate(async () => {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const { room, seen } = window as any;
		const tracks: Record<string, unknown>[] = [];
		for (const person of room.remoteParticipants.values()) {
			for (const pub of person.trackPublications.values()) {
				const report: RTCStatsReport | undefined = await pub.track?.getRTCStatsReport();
				report?.forEach((s) => {
					if (s.type !== 'inbound-rtp') return;
					tracks.push({
						...{ name: pub.trackName, codec: report.get(s.codecId)?.mimeType },
						...{ lost: s.packetsLost, decoded: s.framesDecoded, dropped: s.framesDropped },
						...{ freezes: s.freezeCount, frozen: s.totalFreezesDuration, width: s.frameWidth }
					});
				});
			}
		}
		return { ...seen, tracks };
	});

async function run(
	browser: Browser,
	runner: string,
	count: number,
	{ codecs = 'vp8', viewers = 1, onlyTcp = false } = {}
) {
	const key = () => [...randomBytes(32)];
	const calls = Array.from({ length: count }, (_, i) => ({
		room: `trial-${randomBytes(4).toString('hex')}-${i}`,
		key: key(),
		theirKey: key(),
		index: i % 16
	}));
	const plan = {
		...{ url, codecs, onlyTcp, seconds: SECONDS, bitrate: 2_500_000 },
		calls: calls.map((call) => ({ ...call, token: token(call.room, 'bot') }))
	};
	// The first and the last, which have different keys.
	const watched = [...new Set([calls[0], calls[count - 1]])].slice(0, viewers);
	const pages = await Promise.all(
		watched.map((c) => watch(browser, c.room, { bot: c.key, own: c.theirKey }, c.index))
	);
	const [command, ...args] = RUNNERS[runner];
	const child = spawn(command, [...args, JSON.stringify(plan)], {
		stdio: ['ignore', 'pipe', 'inherit']
	});
	const lines: Line[] = [];
	let text = '';
	child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
		const parts = (text + chunk).split('\n');
		text = parts.pop()!;
		lines.push(...parts.map((line) => JSON.parse(line) as Line));
	});
	const exited = new Promise<number | null>((done) => child.on('close', done));
	try {
		for (const page of pages) {
			await expect(async () => {
				const seen = await picture(page);
				expect(seen).toMatchObject({ width: 1280, bars: 6 });
				expect(seen.moving).toBeGreaterThan(0.005);
				expect((await tones(page)).some((hz) => Math.abs(hz - 440) < 15)).toBe(true);
			}).toPass({ timeout: 20_000 });
		}
		// LiveKit removes whoever isn't fully connected after 20 seconds.
		await expect.poll(() => lines.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(11);
		const tracks = await tracksOnServer(calls.map((c) => c.room));
		const server = await serverLoad().catch(() => 'unknown');
		const seen = await Promise.all(pages.map(received));
		await pages[0].screenshot({ path: test.info().outputPath('picture.png') });
		// Without the first ones, when things still settle.
		const loads = lines
			.slice(2)
			.map(({ load }) => load)
			.sort((a, b) => a - b);
		const load = Math.round(loads[loads.length >> 1] * 10) / 10;
		console.log(
			JSON.stringify({
				runner,
				count,
				codecs,
				onlyTcp,
				load,
				...summary(lines.at(-1)!),
				tracks: tracks.join(),
				server,
				...(NEAR && { lost: `${lost.lost} of ${lost.sent}` })
			})
		);
		for (const one of seen) console.log('  viewer', JSON.stringify(one));
		expect(tracks.every((n) => n === codecs.split(',').length + 1)).toBe(true);
		expect(await exited).toBe(0);
		return { load, lines, seen };
	} catch (error) {
		console.log('bot', lines.length && JSON.stringify(summary(lines.at(-1)!)));
		for (const page of pages) console.log('viewer', JSON.stringify(await received(page)));
		throw error;
	} finally {
		child.kill('SIGKILL');
		await Promise.all(pages.map((page) => page.close()));
	}
}

test.setTimeout(120_000);

for (const runner of (process.env.TRIAL_RUNNERS ?? 'rust').split(',')) {
	for (const count of (process.env.TRIAL_CALLS ?? '1').split(',').map(Number)) {
		test(`${runner}, ${count} calls`, async ({ browser }) => {
			const { lines, seen } = await run(browser, runner, count, {
				codecs: process.env.TRIAL_CODECS,
				viewers: Number(process.env.TRIAL_VIEWERS ?? 2),
				onlyTcp: !!process.env.TRIAL_ONLY_TCP
			});
			const last = lines.at(-1)!;
			expect(summary(last).connected).toBe(count);
			for (const one of seen) expect(one.errors).toEqual([]);
			if (runner === 'typescript') return;
			for (const one of seen) expect(one.messages).toBeGreaterThan(0);
			// The ones with a viewer, who talks and answers.
			for (const call of [last.calls[0], last.calls[count - 1]].slice(0, seen.length)) {
				expect(call.messages).toBeGreaterThan(0);
				expect(call.heard).toBeGreaterThan(100);
				expect(call.unheard).toBe(0);
			}
		});
	}
}
