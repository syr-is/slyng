/** Plays a file or stream into a call with ffmpeg, which has to be installed. */

import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import type { Call, Output } from './call';
import { readIvf, readOggOpus, type Encoded } from './containers';

export interface PlayOptions {
	/** Leave out for a file without a picture. Default true. */
	video?: boolean;
	/** Leave out for a file without sound. Default true. */
	audio?: boolean;
	/** The picture is made to fit in this. Default 1280 by 720. */
	width?: number;
	height?: number;
	fps?: number;
	/** Bits per second for the picture. */
	bitrate?: number;
	ffmpeg?: string;
}

export interface Playback {
	/** Resolves at the end or once stopped, and rejects if ffmpeg fails. */
	done: Promise<void>;
	stop(): Promise<void>;
}

/** Later than this and we carry on from now instead of catching up. */
const MAX_LAG_MS = 500;

/** Sound and picture go by the same clock, which starts with the first frame. */
class Clock {
	private start?: number;

	async until(time: number): Promise<void> {
		this.start ??= performance.now() - time;
		const wait = this.start + time - performance.now();
		if (wait < -MAX_LAG_MS) this.start -= wait;
		if (wait > 1) await new Promise((done) => setTimeout(done, wait));
	}
}

async function pump(frames: AsyncIterable<Encoded>, clock: Clock, out: Output): Promise<void> {
	for await (const { data, time } of frames) {
		await clock.until(time);
		out.write(data, time);
	}
}

/**
 * `input` is a path or address, or ffmpeg arguments for anything else, like
 * `['-f', 'lavfi', '-i', 'testsrc2']`. ffmpeg opens whatever it is told to, so
 * don't pass on what people type without checking it.
 */
export async function play(
	call: Call,
	input: string | string[],
	options: PlayOptions = {}
): Promise<Playback> {
	const { width = 1280, height = 720, fps = 30, bitrate = 2_500_000 } = options;
	const outputs = await Promise.all([
		options.video === false ? null : call.publishVideo({ width, height, bitrate }),
		options.audio === false ? null : call.publishAudio()
	]);
	const [video, audio] = outputs;
	const closeOutputs = () => Promise.all(outputs.map((out) => out?.close()));

	const fit = `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2`;
	const args = [
		...['-hide_banner', '-loglevel', 'error', '-nostdin'],
		...(typeof input === 'string' ? ['-re', '-i', input] : input),
		...(video
			? [
					...['-an', '-vf', `fps=${fps},${fit}`, '-pix_fmt', 'yuv420p'],
					...['-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-threads', '4'],
					...['-lag-in-frames', '0', '-auto-alt-ref', '0', '-error-resilient', '1'],
					...['-b:v', `${bitrate}`, '-maxrate', `${bitrate}`, '-bufsize', `${bitrate}`],
					// ffmpeg can't make a keyframe when someone asks for one, so
					// whoever joins waits up to two seconds for the picture.
					...['-g', `${fps * 2}`, '-flush_packets', '1', '-f', 'ivf', 'pipe:3']
				]
			: []),
		...(audio
			? [
					...['-vn', '-c:a', 'libopus', '-ar', '48000', '-ac', '2', '-b:a', '128k'],
					...['-frame_duration', '20', '-page_duration', '20000'],
					...['-flush_packets', '1', '-f', 'ogg', 'pipe:4']
				]
			: [])
	];
	const child = spawn(options.ffmpeg ?? 'ffmpeg', args, {
		stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe']
	});
	let errors = '';
	child.stderr!.on('data', (chunk: Buffer) => (errors = (errors + chunk).slice(-2000)));

	let stopped = false;
	const kill = () => {
		stopped = true;
		child.kill('SIGKILL');
	};
	const exited = new Promise<void>((resolve, reject) => {
		child.on('error', reject);
		child.on('close', (code) => {
			if (stopped || code === 0) resolve();
			else reject(new Error(`ffmpeg failed: ${errors.trim() || `exit code ${code}`}`));
		});
	});
	call.once('closed', kill);

	const clock = new Clock();
	const done = Promise.all([
		exited,
		video && pump(readIvf(child.stdio[3] as Readable), clock, video),
		audio && pump(readOggOpus(child.stdio[4] as Readable), clock, audio)
	])
		.then(() => {})
		.finally(async () => {
			call.off('closed', kill);
			await closeOutputs();
		});
	// Whoever cares about failures looks at `done`.
	done.catch(() => {});

	return {
		done,
		stop: async () => {
			kill();
			await done.catch(() => {});
		}
	};
}
