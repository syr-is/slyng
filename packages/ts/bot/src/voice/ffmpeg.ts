/** Runs ffmpeg, which has to be installed, and reads what it makes of a source. */

import { spawn } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { readH264, readIvf, readPcm, readRaw, type Encoded } from './containers';
import type { Kind, VideoCodec } from './frame-crypto';
import { PlayerError } from './player-error';

export interface Picture {
	width: number;
	height: number;
	fps: number;
}

export interface FfmpegOptions {
	/** Everything up to and including `-i`. */
	input: string[];
	/** Leave out for sound only. */
	picture?: Picture;
	/** The number of each sound track in the source, or null for the first there is. */
	sounds: (number | null)[];
	/** The same for subtitles. They have to be text. */
	subtitles?: number[];
	/** Let ffmpeg pick, as picture and sound may come from different inputs. */
	anyInput?: boolean;
	/** Goes to ffmpeg's own input. */
	stream?: Readable;
	/** Where to find it. Default `ffmpeg`, wherever the system has it. */
	ffmpeg?: string;
	env?: Record<string, string>;
}

export interface Decoded {
	/** Bare pictures, for `runEncoder`. */
	pictures?: AsyncGenerator<Encoded>;
	/** How big those are, and the line an encoder needs first. Null if there are none. */
	size: Promise<RawSize | null>;
	sounds: AsyncGenerator<Encoded>[];
	/** In the form of an `.srt` file. */
	subtitles: Readable[];
	/** In milliseconds. Null for something live, or if ffmpeg can't tell. */
	duration: Promise<number | null>;
	/** Resolves once ffmpeg is gone, with what it complained about if it failed. */
	exited: Promise<string | null>;
	/** What the source turned out to have. */
	found(): Record<Kind, boolean>;
	/** `reason` is what `exited` will say. */
	kill(reason?: string): void;
}

export interface RawSize {
	width: number;
	height: number;
	header: Buffer;
}

const INSTALL: Partial<Record<NodeJS.Platform, string>> = {
	darwin: 'brew install ffmpeg',
	win32: 'winget install ffmpeg',
	linux: 'sudo apt install ffmpeg, or the same with the package manager you have'
};

/**
 * Made to fit without making small pictures bigger, with black bars where the
 * shape differs. The bars only fill up the shape, not the whole size: apps can
 * then show a small picture as big as they like.
 */
function fit({ width, height, fps }: Picture): string {
	const shape = `${width}/${height}`;
	return [
		'yadif=deint=interlaced',
		// Old television has pixels that aren't square.
		`scale='trunc(iw*sar/2)*2':ih`,
		'setsar=1',
		`scale='min(iw,${width})':'min(ih,${height})':force_original_aspect_ratio=decrease:force_divisible_by=2`,
		`pad='ceil(max(iw,ih*${shape})/2)*2':'ceil(max(ih,iw/(${shape}))/2)*2':-1:-1`,
		`fps=${fps}:start_time=0`
	].join(',');
}

export const QUIET = ['-hide_banner', '-nostdin', '-nostats', '-loglevel', 'level+info'];
/** Subtitles without any formatting, one after the other. */
export const asText = [
	...['-c:s', 'text', '-flush_packets', '1'],
	// Otherwise one that is on already would move everything when starting later.
	...['-avoid_negative_ts', 'disabled', '-f', 'srt']
];

/** Each output gets a pipe of its own, from number 3 on. */
export function ffmpegArguments(options: FfmpegOptions): string[] {
	const { input, picture, sounds, subtitles = [], anyInput } = options;
	let pipe = 3;
	const from = (index: number | null, otherwise: string[]) =>
		index === null ? otherwise : ['-map', `0:${index}`];
	return [
		...QUIET,
		...input,
		...(picture
			? [
					// Not `v`, which would take the cover of an album for a film.
					...(anyInput ? ['-an', '-sn', '-dn'] : ['-map', '0:V:0']),
					...['-vf', fit(picture), '-pix_fmt', 'yuv420p'],
					...['-flush_packets', '1', '-f', 'yuv4mpegpipe', `pipe:${pipe++}`]
				]
			: []),
		...sounds.flatMap((index) => [
			...from(index, anyInput ? ['-vn', '-sn', '-dn'] : ['-map', '0:a:0']),
			// Fills gaps with silence, so that counting samples tells the time.
			...['-af', 'aresample=48000:async=1:first_pts=0'],
			...['-ac', '2', '-flush_packets', '1', '-f', 's16le', `pipe:${pipe++}`]
		]),
		...subtitles.flatMap((index) => ['-map', `0:${index}`, ...asText, `pipe:${pipe++}`])
	];
}

export interface Version extends Picture {
	codec: VideoCodec;
	/** Bits per second. */
	bitrate: number;
}

/** What ffmpeg calls the encoder for each format. */
export const ENCODERS: Record<VideoCodec, string> = {
	vp8: 'libvpx',
	vp9: 'libvpx-vp9',
	h264: 'libx264'
};

const VPX = ['-deadline', 'realtime', '-cpu-used', '8', '-threads', '4', '-lag-in-frames', '0'];
const SETTINGS: Record<VideoCodec, string[]> = {
	vp8: [...VPX, '-auto-alt-ref', '0', '-error-resilient', '1', '-f', 'ivf'],
	vp9: [...VPX, '-row-mt', '1', '-tile-columns', '2', '-error-resilient', '1', '-f', 'ivf'],
	h264: [
		// What every browser can play, with a mark in front of each picture.
		...['-preset', 'veryfast', '-tune', 'zerolatency', '-profile:v', 'baseline'],
		...['-x264-params', 'aud=1:scenecut=0', '-f', 'h264']
	]
};

export function encoderArguments({ codec, width, height, fps, bitrate }: Version): string[] {
	return [
		...[...QUIET, '-probesize', '32', '-r', `${fps}`, '-f', 'yuv4mpegpipe', '-i', 'pipe:0'],
		...['-vf', `scale=${width}:${height}`, '-fps_mode', 'passthrough', '-c:v', ENCODERS[codec]],
		...['-b:v', `${bitrate}`, '-maxrate', `${bitrate}`, '-bufsize', `${bitrate}`],
		// ffmpeg can't make a keyframe when someone asks for one, so whoever
		// joins waits up to two seconds for the picture.
		...['-g', `${Math.round(fps * 2)}`, '-flush_packets', '1', ...SETTINGS[codec], 'pipe:1']
	];
}

/** Refused for the names in a playlist. */
export const PICKY = /allowed_(segment_)?extensions/;

/** Addresses may have someone's password in them, so they don't get passed on. */
const withoutAddresses = (text: string) => text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'",]+/gi, '…');

function explain(log: string, code: number | null): string {
	const lines = log
		.split('\n')
		.filter((line) => /\[(error|fatal|panic)\]/.test(line))
		.map((line) => line.replace(/\[[^\]]*\]\s*/g, '').trim())
		.filter(Boolean);
	return withoutAddresses([...new Set(lines)].slice(-3).join('; ')) || `exit code ${code}`;
}

/** Windows takes `HTTP_PROXY` and `http_proxy` for the same, and keeps only one. */
function withEnv(env: Record<string, string> = {}): NodeJS.ProcessEnv {
	const others = Object.entries(process.env).filter(([name]) => !(name.toLowerCase() in env));
	return { ...Object.fromEntries(others), ...env };
}

/** ffmpeg isn't there, or isn't what we think it is. */
export function notStarted(error: NodeJS.ErrnoException): PlayerError {
	if (error.code !== 'ENOENT') {
		return new PlayerError('source_failed', `ffmpeg could not be started: ${error.message}`);
	}
	const how = INSTALL[process.platform] ?? 'see https://ffmpeg.org/download.html';
	return new PlayerError(
		'ffmpeg_missing',
		`ffmpeg is needed to play anything and wasn't found. Install it (${how}) and try again`
	);
}

export interface Ran {
	out: string;
	/** What it complained about, or null if all went well. */
	problem: string | null;
}

/** Runs ffmpeg or ffprobe to the end, for something that doesn't take long. */
export function runOnce(
	program: string,
	args: string[],
	{ env, timeoutMs = 30_000, maxBytes = 8 * 1024 * 1024 }: RunOptions = {}
): Promise<Ran> {
	const child = spawn(program, args, {
		stdio: ['ignore', 'pipe', 'pipe'],
		env: withEnv(env),
		windowsHide: true
	});
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		let size = 0;
		let log = '';
		let killedFor: string | undefined;
		const kill = (reason: string) => {
			killedFor = reason;
			child.kill('SIGKILL');
		};
		const timer = setTimeout(() => kill('it took too long'), timeoutMs);
		child.stdout.on('data', (chunk: Buffer) => {
			chunks.push(chunk);
			if ((size += chunk.length) > maxBytes) kill('there is too much in it');
		});
		child.stderr
			.setEncoding('utf8')
			.on('data', (chunk: string) => (log = (log + chunk).slice(-8000)));
		child.on('error', (error) => {
			clearTimeout(timer);
			reject(notStarted(error));
		});
		child.on('close', (code) => {
			clearTimeout(timer);
			const problem = killedFor ?? (code === 0 ? null : explain(log, code));
			resolve({ out: Buffer.concat(chunks).toString('utf8'), problem });
		});
	});
}

interface RunOptions {
	env?: Record<string, string>;
	timeoutMs?: number;
	maxBytes?: number;
}

export interface Encoder {
	/** Without times: one for each picture, in the same order. */
	frames: AsyncGenerator<Encoded>;
	stdin: Writable;
	/** With what it complained about. Only if it stops by itself. */
	failed: Promise<string>;
	kill(): void;
}

/** Makes one version of the bare pictures that are written to it. */
export function runEncoder(version: Version, ffmpeg = 'ffmpeg'): Encoder {
	const child = spawn(ffmpeg, encoderArguments(version), {
		stdio: ['pipe', 'pipe', 'pipe'],
		windowsHide: true
	});
	let log = '';
	let killed = false;
	child.stdin.on('error', () => {});
	child.stderr
		.setEncoding('utf8')
		.on('data', (chunk: string) => (log = (log + chunk).slice(-8000)));
	const failed = new Promise<string>((resolve) => {
		child.on('error', (error) => !killed && resolve(error.message));
		child.on('close', (code) => !killed && resolve(explain(log, code)));
	});
	return {
		frames: version.codec === 'h264' ? readH264(child.stdout) : readIvf(child.stdout),
		stdin: child.stdin,
		failed,
		kill() {
			killed = true;
			child.kill('SIGKILL');
		}
	};
}

export function runFfmpeg(options: FfmpegOptions): Decoded {
	const { ffmpeg = 'ffmpeg', picture, sounds, subtitles = [], stream, env } = options;
	const pipes = Array<'pipe'>((picture ? 1 : 0) + sounds.length + subtitles.length).fill('pipe');
	const child = spawn(ffmpeg, ffmpegArguments(options), {
		stdio: [stream ? 'pipe' : 'ignore', 'ignore', 'pipe', ...pipes],
		env: withEnv(env),
		windowsHide: true
	});
	if (stream && child.stdin) {
		// It stops reading when it has enough.
		child.stdin.on('error', () => {});
		stream.on('error', () => child.stdin!.end());
		stream.pipe(child.stdin);
	}

	let log = '';
	let killedFor: string | undefined;
	const found = { video: false, audio: false };
	let tellDuration!: (duration: number | null) => void;
	const duration = new Promise<number | null>((resolve) => (tellDuration = resolve));
	let tellSize!: (size: RawSize | null) => void;
	const size = new Promise<RawSize | null>((resolve) => (tellSize = resolve));
	if (!picture) tellSize(null);
	child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
		log = (log + chunk).slice(-8000);
		for (const [line, kind] of log.matchAll(/Stream #\d+:.*: (Video|Audio): .*/g)) {
			if (!line.includes('(attached pic)')) found[kind.toLowerCase() as Kind] = true;
		}
		const length = /Duration: (?:N\/A|(\d+):(\d+):([\d.]+))/.exec(log);
		if (!length) return;
		const [, hours, minutes, seconds] = length;
		tellDuration(seconds ? (+hours * 3600 + +minutes * 60 + +seconds) * 1000 : null);
	});

	const exited = new Promise<string | null>((resolve, reject) => {
		child.on('error', (error: NodeJS.ErrnoException) => {
			tellDuration(null);
			tellSize(null);
			reject(notStarted(error));
		});
		child.on('close', (code) => {
			tellDuration(null);
			tellSize(null);
			resolve(code === 0 ? null : (killedFor ?? explain(log, code)));
		});
	});
	exited.catch(() => {});

	const outputs = child.stdio.slice(3) as Readable[];
	return {
		pictures: picture && readRaw(outputs.shift()!, tellSize),
		size,
		sounds: outputs.splice(0, sounds.length).map(readPcm),
		subtitles: outputs,
		duration,
		exited,
		found: () => found,
		kill: (reason) => {
			killedFor = reason;
			if (stream && child.stdin) stream.unpipe(child.stdin);
			child.kill('SIGKILL');
		}
	};
}
