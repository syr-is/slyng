import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Browser, Page } from '@playwright/test';
import { apiEnv, WEB_URL } from './env';

/** How loud the call is for a listener: the fake microphone beeps every second. */
export async function loudest(page: Page, ms = 1500): Promise<number> {
	return page.evaluate(async (ms) => {
		const audio = [...document.querySelectorAll('audio')].find((el) => el.srcObject);
		if (!audio) return -1;
		const context = new AudioContext();
		await context.resume();
		const analyser = context.createAnalyser();
		context.createMediaStreamSource(audio.srcObject as MediaStream).connect(analyser);
		const samples = new Float32Array(analyser.fftSize);
		let peak = 0;
		for (const end = performance.now() + ms; performance.now() < end; ) {
			analyser.getFloatTimeDomainData(samples);
			for (const s of samples) peak = Math.max(peak, Math.abs(s));
			await new Promise((r) => setTimeout(r, 20));
		}
		await context.close();
		return peak;
	}, ms);
}

export const CALL_KEYS = { public_key: `B${'A'.repeat(86)}`, pq_key_hash: 'A'.repeat(43) };

/**
 * How much of the time it is quiet. The fake microphone is silent between
 * beeps, but sound that can't be decrypted turns into constant noise.
 */
export async function quietShare(page: Page, ms = 3000): Promise<number> {
	return page.evaluate(async (ms) => {
		const audio = [...document.querySelectorAll('audio')].find((el) => el.srcObject);
		if (!audio) return -1;
		const context = new AudioContext();
		await context.resume();
		const analyser = context.createAnalyser();
		context.createMediaStreamSource(audio.srcObject as MediaStream).connect(analyser);
		const samples = new Float32Array(analyser.fftSize);
		let quiet = 0;
		let total = 0;
		for (const end = performance.now() + ms; performance.now() < end; total++) {
			analyser.getFloatTimeDomainData(samples);
			if (samples.every((s) => Math.abs(s) < 0.02)) quiet++;
			await new Promise((r) => setTimeout(r, 20));
		}
		await context.close();
		return quiet / total;
	}, ms);
}

/** How many frames of someone's camera this page has managed to show. */
export async function framesShown(page: Page, ms = 2000): Promise<number> {
	return page.evaluate(async (ms) => {
		const count = () =>
			[...document.querySelectorAll('video')]
				.filter((el) => !el.muted)
				.reduce((sum, el) => sum + el.getVideoPlaybackQuality().totalVideoFrames, 0);
		const before = count();
		await new Promise((r) => setTimeout(r, ms));
		return count() - before;
	}, ms);
}

/**
 * Join a call the way whoever runs the server could: with a token signed by
 * LiveKit's own secret, for a name of their choosing.
 */
export async function eavesdrop(browser: Browser, channelId: string, identity: string) {
	const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
	const now = Math.floor(Date.now() / 1000);
	const unsigned = [
		encode({ alg: 'HS256', typ: 'JWT' }),
		encode({
			iss: apiEnv.LIVEKIT_API_KEY,
			sub: identity,
			nbf: now - 10,
			exp: now + 600,
			video: { room: `voice:${channelId}`, roomJoin: true, canSubscribe: true }
		})
	].join('.');
	const secret = String(apiEnv.LIVEKIT_API_SECRET);
	const token = `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`;

	const page = await browser.newPage();
	await page.goto(`${WEB_URL}/favicon.ico`);
	await page.setContent('<body></body>');
	const path = createRequire(import.meta.url)
		.resolve('livekit-client')
		.replace(/livekit-client\.\w+(\.\w+)?$/, 'livekit-client.umd.js');
	await page.addScriptTag({ path });
	await page.evaluate(
		async ([url, token]) => {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const { Room } = (window as any).LivekitClient;
			const room = new Room();
			room.on('trackSubscribed', (track: { attach(): HTMLMediaElement }) => {
				const el = track.attach();
				el.muted = el.tagName === 'AUDIO';
				document.body.append(el);
			});
			await room.connect(url, token);
			Object.assign(window, { room });
		},
		[String(apiEnv.LIVEKIT_PUBLIC_URL), token] as const
	);
	return page;
}

/** What has reached this eavesdropper, and how much of it could be decoded. */
export function received(page: Page) {
	return page.evaluate(async () => {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const { room } = window as any;
		const out = { bytes: 0, framesReceived: 0, framesDecoded: 0, encryption: [] as number[] };
		for (const person of room.remoteParticipants.values()) {
			for (const pub of person.trackPublications.values()) {
				out.encryption.push(pub.trackInfo.encryption);
				const report: RTCStatsReport | undefined = await pub.track?.getRTCStatsReport();
				report?.forEach((s) => {
					if (s.type !== 'inbound-rtp') return;
					out.bytes += s.bytesReceived;
					out.framesReceived += s.framesReceived ?? 0;
					out.framesDecoded += s.framesDecoded ?? 0;
				});
			}
		}
		return out;
	});
}

/**
 * How green the greenest video is. Chrome's fake camera shows a green
 * picture, while what a decoder makes of encrypted frames is grey noise.
 */
export function greenness(page: Page): Promise<number> {
	return page.evaluate(async () => {
		const canvas = Object.assign(document.createElement('canvas'), { width: 32, height: 18 });
		const context = canvas.getContext('2d', { willReadFrequently: true })!;
		let most = 0;
		for (let look = 0; look < 20; look++) {
			for (const video of document.querySelectorAll('video')) {
				if (!video.videoWidth) continue;
				context.drawImage(video, 0, 0, 32, 18);
				const { data } = context.getImageData(0, 0, 32, 18);
				let sum = 0;
				for (let i = 0; i < data.length; i += 4) sum += data[i + 1] - (data[i] + data[i + 2]) / 2;
				most = Math.max(most, sum / (data.length / 4));
			}
			await new Promise((done) => setTimeout(done, 100));
		}
		return most;
	});
}

/** Who is in a call according to LiveKit itself, with the `sid` of their visit. */
export async function peopleInCall(channelId: string): Promise<Record<string, string>> {
	const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
	const room = `voice:${channelId}`;
	const unsigned = [
		encode({ alg: 'HS256', typ: 'JWT' }),
		encode({
			iss: apiEnv.LIVEKIT_API_KEY,
			exp: Math.floor(Date.now() / 1000) + 60,
			video: { roomAdmin: true, room }
		})
	].join('.');
	const signature = createHmac('sha256', String(apiEnv.LIVEKIT_API_SECRET)).update(unsigned);
	const url = String(apiEnv.LIVEKIT_PUBLIC_URL).replace(/^ws/, 'http');
	const res = await fetch(`${url}/twirp/livekit.RoomService/ListParticipants`, {
		method: 'POST',
		headers: {
			authorization: `Bearer ${unsigned}.${signature.digest('base64url')}`,
			'content-type': 'application/json'
		},
		body: JSON.stringify({ room })
	});
	// Not found once everyone has left.
	if (!res.ok && res.status !== 404) throw new Error(`LiveKit answered ${res.status}`);
	const { participants = [] } = (await res.json()) as {
		participants?: { identity: string; sid: string }[];
	};
	return Object.fromEntries(participants.map((p) => [p.identity, p.sid]));
}
