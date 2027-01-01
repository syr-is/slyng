/** Plays from a `RewindBuffer`: pictures onto canvases, sound through WebAudio. */

import type { RewindBuffer, RewindCodec, RewindEntry, RewindKind } from './rewind-buffer';

/** From a click to the first sound, so that it has time to be decoded. */
const LEAD_S = 0.15;
/** Sound is got ready this far ahead, as pages in the background only wake up once a second. */
const SOUND_AHEAD_MS = 2000;
const PICTURES_AHEAD_MS = 1000;
/** Decoded pictures are big. */
const MAX_PICTURES = 8;
/** Nothing at all for longer than this is skipped. */
const GAP_MS = 1000;
/** Pictures later than this are left out, up to the next keyframe if there is one. */
const LATE_MS = 500;
const RATE = 48_000;

const DECODERS: Record<Exclude<RewindCodec, 'h264'>, string> = {
	vp8: 'vp8',
	// The level only says how big it may get.
	vp9: 'vp09.00.51.08',
	opus: 'opus'
};
const SOUND = { codec: DECODERS.opus, sampleRate: RATE, numberOfChannels: 2 };

/** What WebCodecs calls it. For H.264, the stream says so itself. */
export function decoderFor(codec: RewindCodec, keyframe: ArrayBuffer): string {
	if (codec !== 'h264') return DECODERS[codec];
	const bytes = new Uint8Array(keyframe);
	for (let i = 0; i + 6 < bytes.length; i++) {
		const isStart = bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1;
		if (!isStart || (bytes[i + 3] & 31) !== 7) continue;
		const profile = [...bytes.subarray(i + 4, i + 7)];
		return `avc1.${profile.map((b) => b.toString(16).padStart(2, '0')).join('')}`;
	}
	return 'avc1.42e01f';
}

/** Which formats this app can play again. None if it can't do sound or pictures. */
export async function playableAgain(): Promise<ReadonlySet<RewindCodec>> {
	if (typeof VideoDecoder === 'undefined' || typeof AudioDecoder === 'undefined') return new Set();
	const known = new Set<RewindCodec>();
	const sound = await AudioDecoder.isConfigSupported(SOUND).catch(() => null);
	if (!sound?.supported) return known;
	known.add('opus');
	for (const codec of ['vp8', 'vp9', 'h264'] as const) {
		const config = { codec: decoderFor(codec, new ArrayBuffer(0)) };
		const answer = await VideoDecoder.isConfigSupported(config).catch(() => null);
		if (answer?.supported) known.add(codec);
	}
	return known;
}

/** Goes through one kind of thing in the buffer, also while more arrives. */
class Cursor {
	private last: RewindEntry | null = null;
	private ahead: RewindEntry | null = null;

	constructor(
		private readonly buffer: RewindBuffer,
		private readonly kind: RewindKind,
		private from: number
	) {}

	get next(): RewindEntry | null {
		return (this.ahead ??= this.last
			? this.buffer.next(this.last)
			: this.buffer.find(this.kind, this.from));
	}
	pass(): void {
		this.last = this.ahead ?? this.last;
		this.ahead = null;
	}
	jump(to: RewindEntry): void {
		this.ahead = to;
	}
}

export class RewindPlayer {
	private readonly context = new AudioContext({ sampleRate: RATE });
	private readonly canvases = new Set<HTMLCanvasElement>();
	/** The time `start.time` is heard when the context's clock says `start.clock`. */
	private start = { time: 0, clock: 0 };
	private pictures!: Cursor;
	private sounds!: Cursor;
	/** Of what is scheduled. Replaced to silence it. */
	private output?: GainNode;
	private soundUntil = 0;
	/** Keeps packets exactly one after the other. */
	private anchor: { run: number; rtp: number; clock: number } | null = null;
	private video?: VideoDecoder;
	private audio?: AudioDecoder;
	private configured = '';
	private frames: VideoFrame[] = [];
	private shown: VideoFrame | null = null;
	private shownAt = 0;
	private nextFrame = 0;

	constructor(
		private readonly buffer: RewindBuffer,
		/** From 0 to 1, asked again all the time. */
		private readonly loudness: () => number
	) {}

	/** What is heard now, in milliseconds since 1970. */
	get position(): number {
		const late = this.context.outputLatency || 0;
		const passed = this.context.currentTime - late - this.start.clock;
		return this.start.time + Math.max(0, passed) * 1000;
	}

	seek(time: number): void {
		this.reset();
		void this.context.resume();
		this.start = { time, clock: this.context.currentTime + LEAD_S };
		this.pictures = new Cursor(this.buffer, 'picture', time);
		this.sounds = new Cursor(this.buffer, 'sound', time);
		this.output = this.context.createGain();
		this.output.connect(this.context.destination);
		this.soundUntil = 0;
		this.nextFrame ||= requestAnimationFrame(this.draw);
		this.tick();
	}

	stop(): void {
		cancelAnimationFrame(this.nextFrame);
		this.reset();
		this.shown?.close();
		this.shown = null;
		void this.context.close();
	}

	/** Svelte action for a canvas to show it on. */
	readonly show = (canvas: HTMLCanvasElement) => {
		this.canvases.add(canvas);
		if (this.shown) this.paint(canvas, this.shown);
		return { destroy: () => this.canvases.delete(canvas) };
	};
	get isShown(): boolean {
		return this.canvases.size > 0;
	}

	/** Several times a second. Gets ready what comes next. */
	tick(): void {
		if (this.output) this.output.gain.value = this.loudness();
		this.feedSound();
		this.feedPictures();
		this.skipGap();
	}

	private reset(): void {
		this.output?.disconnect();
		this.anchor = null;
		this.dropPictures();
		if (this.audio && this.audio.state !== 'closed') this.audio.close();
		this.audio = undefined;
	}

	private dropPictures(): void {
		if (this.video && this.video.state !== 'closed') this.video.close();
		this.video = undefined;
		this.configured = '';
		for (const frame of this.frames.splice(0)) frame.close();
	}

	private feedSound(): void {
		const until = this.position + SOUND_AHEAD_MS;
		for (let next = this.sounds.next; next && next.time < until; next = this.sounds.next) {
			this.sounds.pass();
			this.soundUntil = next.time;
			const clock = this.clockOf(next);
			if (clock < this.context.currentTime) continue;
			this.audio ??= this.soundDecoder();
			const timestamp = Math.round(clock * 1e6);
			this.audio.decode(new EncodedAudioChunk({ type: 'key', timestamp, data: next.item.data }));
		}
	}

	/** When a packet has to start, on the clock of the context. */
	private clockOf({ run, item, time }: RewindEntry): number {
		const wanted = this.start.clock + (time - this.start.time) / 1000;
		const { anchor } = this;
		if (anchor?.run === run.id) {
			const clock = anchor.clock + (item.rtp - anchor.rtp) / RATE;
			if (Math.abs(clock - wanted) < 0.04) return clock;
		}
		const clock = Math.round(wanted * RATE) / RATE;
		this.anchor = { run: run.id, rtp: item.rtp, clock };
		return clock;
	}

	private soundDecoder(): AudioDecoder {
		const { context, output } = this;
		const decoder = new AudioDecoder({
			output: (sound) => {
				const { numberOfChannels, numberOfFrames, sampleRate } = sound;
				const clock = Math.round((sound.timestamp / 1e6) * RATE) / RATE;
				const samples = context.createBuffer(numberOfChannels, numberOfFrames, sampleRate);
				for (let planeIndex = 0; planeIndex < numberOfChannels; planeIndex++) {
					const plane = samples.getChannelData(planeIndex);
					sound.copyTo(plane, { planeIndex, format: 'f32-planar' });
				}
				sound.close();
				if (clock < context.currentTime || output !== this.output) return;
				const node = new AudioBufferSourceNode(context, { buffer: samples });
				node.connect(output!);
				node.start(clock);
			},
			// A new one goes on with the next packet.
			error: () => {
				if (this.audio === decoder) this.audio = undefined;
			}
		});
		decoder.configure(SOUND);
		return decoder;
	}

	private feedPictures(): void {
		const { pictures, position } = this;
		if (pictures.next && pictures.next.time < position - LATE_MS) {
			const key = this.buffer.find('picture', position);
			if (key && key.time > pictures.next.time) pictures.jump(key);
		}
		for (let next = pictures.next; next; next = pictures.next) {
			const isLate = next.time < position;
			const waiting = this.frames.length + (this.video?.decodeQueueSize ?? 0);
			if (next.time > position + PICTURES_AHEAD_MS) break;
			if (waiting >= (isLate ? 4 * MAX_PICTURES : MAX_PICTURES)) break;
			pictures.pass();
			const { run, item, time } = next;
			if (item.key) {
				const codec = decoderFor(run.codec, item.data);
				this.video ??= this.pictureDecoder();
				if (codec !== this.configured) this.video.configure({ codec, optimizeForLatency: true });
				this.configured = codec;
			}
			// After an error, only a keyframe is a beginning.
			if (!this.configured) continue;
			const type = item.key ? 'key' : 'delta';
			const timestamp = Math.round(time * 1000);
			this.video!.decode(new EncodedVideoChunk({ type, timestamp, data: item.data }));
		}
	}

	private pictureDecoder(): VideoDecoder {
		const decoder = new VideoDecoder({
			output: (frame) => {
				if (this.video !== decoder) return frame.close();
				this.frames.push(frame);
				this.leaveOut();
				this.feedPictures();
			},
			error: () => {
				if (this.video === decoder) this.dropPictures();
			}
		});
		return decoder;
	}

	/** Of the pictures that were due, only the last one matters. */
	private leaveOut(): void {
		const { frames, position } = this;
		while (frames.length > 1 && frames[1].timestamp <= position * 1000) frames.shift()!.close();
	}

	private readonly draw = () => {
		this.nextFrame = requestAnimationFrame(this.draw);
		this.leaveOut();
		const [frame] = this.frames;
		const { position } = this;
		if (!frame || frame.timestamp > position * 1000) return;
		// On the way from the keyframe to where someone wants to be.
		const isLate = frame.timestamp < (position - LATE_MS / 2) * 1000;
		const isComing = !!this.video?.decodeQueueSize || (this.pictures.next?.time ?? Infinity) < position;
		if (isLate && isComing && performance.now() - this.shownAt < GAP_MS) return;
		this.frames.shift();
		this.shown?.close();
		this.shown = frame;
		this.shownAt = performance.now();
		for (const canvas of this.canvases) this.paint(canvas, frame);
		this.feedPictures();
	};

	private paint(canvas: HTMLCanvasElement, frame: VideoFrame): void {
		const { displayWidth, displayHeight } = frame;
		if (canvas.width !== displayWidth) canvas.width = displayWidth;
		if (canvas.height !== displayHeight) canvas.height = displayHeight;
		canvas.getContext('2d')?.drawImage(frame, 0, 0, displayWidth, displayHeight);
	}

	/** The stream broke off there, or nobody was watching. */
	private skipGap(): void {
		const { position } = this;
		if (this.soundUntil > position || this.frames.length || this.video?.decodeQueueSize) return;
		const next = Math.min(
			this.pictures.next?.time ?? Infinity,
			this.sounds.next?.time ?? Infinity
		);
		if (next !== Infinity && next > position + GAP_MS) this.seek(next);
	}
}
