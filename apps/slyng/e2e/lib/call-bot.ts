import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Page } from '@playwright/test';
import { API_URL } from './env';

export interface BotReport {
	members: { did: string; hasKey: boolean; ready: boolean }[];
	code: string;
	/** Frames it got but had no key for. */
	undecryptable: number;
	/** Sound since the last report, by who made it. */
	heard: Record<string, { packets: number; quiet: number; peak: number }>;
	/** Pictures decoded so far, by who sent them. */
	seen: Record<string, { frames: number; moved: number }>;
	state: 'idle' | 'buffering' | 'playing' | 'paused';
	/** CPU time over real time, without ffmpeg. */
	load: number;
}

/** Runs `call-bot.mjs` and collects what it reports. */
export function startCallBot(token: string, channelId: string, env: Record<string, string> = {}) {
	const script = fileURLToPath(new URL('./call-bot.mjs', import.meta.url));
	const child = spawn(process.execPath, [script], {
		env: { ...process.env, API_URL, TOKEN: token, CHANNEL_ID: channelId, ...env },
		stdio: ['pipe', 'pipe', 'inherit']
	});
	const reports: BotReport[] = [];
	let line = '';
	child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
		const lines = (line + chunk).split('\n');
		line = lines.pop()!;
		reports.push(...lines.map((l) => JSON.parse(l) as BotReport));
	});
	/** Which encoders it has running at the moment. */
	const encoders = async () => {
		const { stdout } = await promisify(execFile)('ps', ['-A', '-o', 'ppid=,command=']);
		return stdout
			.split('\n')
			.filter((line) => Number.parseInt(line) === child.pid)
			.flatMap((line) => /-c:v (\S+)/.exec(line)?.[1] ?? [])
			.sort();
	};
	const exited = new Promise<number | null>((done) => child.on('close', done));

	return {
		pid: child.pid!,
		get last(): BotReport | undefined {
			return reports.at(-1);
		},
		/** Only what it reports in the next `ms`. */
		async listen(did: string, ms = 3000) {
			const from = reports.length;
			await new Promise((r) => setTimeout(r, ms));
			const heard = reports.slice(from).flatMap((r) => r.heard[did] ?? []);
			const packets = heard.reduce((sum, h) => sum + h.packets, 0);
			return {
				packets,
				peak: Math.max(0, ...heard.map((h) => h.peak)),
				quiet: packets ? heard.reduce((sum, h) => sum + h.quiet, 0) / packets : 0
			};
		},
		encoders,
		tell: (command: 'pause' | 'resume' | `seek ${number}`) => child.stdin.write(`${command}\n`),
		leave() {
			child.stdin.end();
			return exited;
		},
		kill: () => child.kill('SIGKILL')
	};
}

/** The loudest frequency in each sound this page is playing, in Hz. */
export function tones(page: Page): Promise<number[]> {
	return page.evaluate(async () => {
		const sounds = [...document.querySelectorAll('audio')].filter((el) => el.srcObject);
		const context = new AudioContext();
		await context.resume();
		const analysers = sounds.map((el) => {
			const analyser = context.createAnalyser();
			analyser.fftSize = 8192;
			context.createMediaStreamSource(el.srcObject as MediaStream).connect(analyser);
			return analyser;
		});
		await new Promise((r) => setTimeout(r, 1000));
		const found = analysers.map((analyser) => {
			const levels = new Float32Array(analyser.frequencyBinCount);
			analyser.getFloatFrequencyData(levels);
			const top = levels.indexOf(Math.max(...levels));
			return levels[top] > -50 ? (top * context.sampleRate) / analyser.fftSize : 0;
		});
		await context.close();
		return found;
	});
}

/**
 * What the biggest video shows: how many of the test picture's six colour bars
 * are in their place, and how much of it moves.
 */
export function picture(page: Page): Promise<{ width: number; bars: number; moving: number }> {
	return page.evaluate(async () => {
		const video = [...document.querySelectorAll('video')]
			.filter((el) => !el.muted && el.videoWidth)
			.sort((a, b) => b.videoWidth - a.videoWidth)[0];
		if (!video) return { width: 0, bars: 0, moving: 0 };
		const canvas = document.createElement('canvas');
		[canvas.width, canvas.height] = [180, 90];
		const context = canvas.getContext('2d', { willReadFrequently: true })!;
		const look = () => {
			context.drawImage(video, 0, 0, canvas.width, canvas.height);
			return context.getImageData(0, 0, canvas.width, canvas.height).data;
		};
		const before = look();
		await new Promise((r) => setTimeout(r, 500));
		const after = look();
		let moved = 0;
		for (let i = 0; i < after.length; i += 4) {
			if ([0, 1, 2].some((c) => Math.abs(after[i + c] - before[i + c]) > 40)) moved++;
		}
		// Red, green, yellow, blue, magenta, cyan, along the bottom.
		const bars = ['100', '010', '110', '001', '101', '011'].filter((bar, i) => {
			const at = 4 * (85 * canvas.width + 30 * i + 15);
			return [...bar].every((on, c) => (on === '1' ? after[at + c] > 180 : after[at + c] < 75));
		});
		return { width: video.videoWidth, bars: bars.length, moving: (moved * 4) / after.length };
	});
}

/**
 * How much later the beep of `startStation` is heard than its flash is seen,
 * in milliseconds. The middle of what several of them say.
 */
export function soundDelay(page: Page): Promise<number> {
	return page.evaluate(async () => {
		const video = [...document.querySelectorAll('video')]
			.filter((el) => !el.muted && el.videoWidth)
			.sort((a, b) => b.videoWidth - a.videoWidth)[0];
		const canvas = document.createElement('canvas');
		[canvas.width, canvas.height] = [64, 36];
		const picture = canvas.getContext('2d', { willReadFrequently: true })!;
		const flashes: number[] = [];
		let bright = true;
		let watching = true;
		const look = () => {
			picture.drawImage(video, 0, 0, canvas.width, canvas.height);
			const now = picture.getImageData(32, 14, 1, 1).data[0] > 128;
			if (now && !bright) flashes.push(performance.now());
			bright = now;
			if (watching) video.requestVideoFrameCallback(look);
		};
		video.requestVideoFrameCallback(look);

		const context = new AudioContext();
		await context.resume();
		const analyser = context.createAnalyser();
		[analyser.fftSize, analyser.smoothingTimeConstant] = [1024, 0];
		for (const el of document.querySelectorAll('audio')) {
			if (el.srcObject)
				context.createMediaStreamSource(el.srcObject as MediaStream).connect(analyser);
		}
		const levels = new Float32Array(analyser.frequencyBinCount);
		const beeps: number[] = [];
		let loud = true;
		const listening = setInterval(() => {
			analyser.getFloatFrequencyData(levels);
			const now = levels[Math.round((3000 * analyser.fftSize) / context.sampleRate)] > -40;
			if (now && !loud) beeps.push(performance.now());
			loud = now;
		}, 5);
		await new Promise((r) => setTimeout(r, 11_000));
		watching = false;
		clearInterval(listening);
		await context.close();
		const delays = flashes
			.map((at) => beeps.map((b) => b - at).sort((a, b) => Math.abs(a) - Math.abs(b))[0])
			.filter((delay) => delay !== undefined && Math.abs(delay) < 1000)
			.sort((a, b) => a - b);
		return delays.length < 3 ? NaN : delays[Math.floor(delays.length / 2)];
	});
}
