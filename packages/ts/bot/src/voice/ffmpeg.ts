/** Runs ffmpeg, which has to be installed, and reads what it makes of a source. */

import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import { readIvf, readPcm, type Encoded } from './containers';
import type { Kind } from './frame-crypto';
import { PlayerError } from './player-error';

export interface Picture {
	width: number;
	height: number;
	fps: number;
	/** Bits per second. */
	bitrate: number;
}

export interface FfmpegOptions {
	/** Everything up to and including `-i`. */
	input: string[];
	/** Leave out for sound only. */
	picture?: Picture;
	sound: boolean;
	/** Let ffmpeg pick, as picture and sound may come from different inputs. */
	anyInput?: boolean;
	/** Goes to ffmpeg's own input. */
	stream?: Readable;
	/** Where to find it. Default `ffmpeg`, wherever the system has it. */
	ffmpeg?: string;
	env?: Record<string, string>;
}

export interface Decoded {
	video?: AsyncGenerator<Encoded>;
	audio?: AsyncGenerator<Encoded>;
	/** In milliseconds. Null for something live, or if ffmpeg can't tell. */
	duration: Promise<number | null>;
	/** Resolves once ffmpeg is gone, with what it complained about if it failed. */
	exited: Promise<string | null>;
	/** What the source turned out to have. */
	found(): Record<Kind, boolean>;
	/** `reason` is what `exited` will say. */
	kill(reason?: string): void;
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

export function ffmpegArguments({ input, picture, sound, anyInput }: FfmpegOptions): string[] {
	return [
		...['-hide_banner', '-nostdin', '-nostats', '-loglevel', 'level+info', ...input],
		...(picture
			? [
					// Not `v`, which would take the cover of an album for a film.
					...(anyInput ? ['-an', '-sn', '-dn'] : ['-map', '0:V:0']),
					...['-vf', fit(picture), '-pix_fmt', 'yuv420p'],
					...['-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-threads', '4'],
					...['-lag-in-frames', '0', '-auto-alt-ref', '0', '-error-resilient', '1'],
					...['-b:v', `${picture.bitrate}`, '-maxrate', `${picture.bitrate}`],
					...['-bufsize', `${picture.bitrate}`],
					// ffmpeg can't make a keyframe when someone asks for one, so
					// whoever joins waits up to two seconds for the picture.
					...['-g', `${Math.round(picture.fps * 2)}`, '-flush_packets', '1', '-f', 'ivf', 'pipe:3']
				]
			: []),
		...(sound
			? [
					// Fills gaps with silence, so that counting samples tells the time.
					...(anyInput ? ['-vn', '-sn', '-dn'] : ['-map', '0:a:0']),
					...['-af', 'aresample=48000:async=1:first_pts=0'],
					...['-ac', '2', '-flush_packets', '1', '-f', 's16le', 'pipe:4']
				]
			: [])
	];
}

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

export function runFfmpeg(options: FfmpegOptions): Decoded {
	const { ffmpeg = 'ffmpeg', picture, sound, stream, env } = options;
	const child = spawn(ffmpeg, ffmpegArguments(options), {
		stdio: [stream ? 'pipe' : 'ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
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
			const missing = error.code === 'ENOENT';
			const how = INSTALL[process.platform] ?? 'see https://ffmpeg.org/download.html';
			reject(
				missing
					? new PlayerError(
							'ffmpeg_missing',
							`ffmpeg is needed to play anything and wasn't found. Install it (${how}) and try again`
						)
					: new PlayerError('source_failed', `ffmpeg could not be started: ${error.message}`)
			);
		});
		child.on('close', (code) => {
			tellDuration(null);
			resolve(code === 0 ? null : (killedFor ?? explain(log, code)));
		});
	});
	exited.catch(() => {});

	return {
		video: picture && readIvf(child.stdio[3] as Readable),
		audio: sound ? readPcm(child.stdio[4] as Readable) : undefined,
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
