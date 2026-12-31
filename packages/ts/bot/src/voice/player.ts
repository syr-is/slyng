/** Plays files and streams into a call. */

import { EventEmitter } from 'node:events';
import type { Readable } from 'node:stream';
import OpusScript from 'opusscript';
import type { Call, Output } from './call';
import type { Encoded } from './containers';
import { runFfmpeg, type Decoded, type Picture } from './ffmpeg';
import type { Kind } from './frame-crypto';
import { GATED, gateAddress, throughGate } from './gate';
import { PlayerError } from './player-error';
import { Playout } from './playout';
import { checkSource, type SourceRules } from './source';

/**
 * A path or address, a stream of a file's bytes, or your own ffmpeg arguments
 * up to and including `-i`. Those last ones aren't checked at all.
 */
export type PlaySource = string | URL | Readable | { input: string[] };

export interface PlayOptions extends SourceRules {
	/** The picture is made to fit in this, never bigger. Default 1280 by 720. */
	width?: number;
	height?: number;
	/** Default 30. */
	fps?: number;
	/** Bits per second for the picture. Default 2.5 million. */
	bitrate?: number;
	/** Leave out the picture. */
	audioOnly?: boolean;
	/** Where to start, in milliseconds. Not for live streams. */
	start?: number;
	/** Whether to stay with the present after a stall. Found out by itself. */
	live?: boolean;
	/** What to tell web servers we are. */
	userAgent?: string;
	/** Where ffmpeg is, if not where the system looks for programs. */
	ffmpeg?: string;
}

export type PlayerState = 'idle' | 'buffering' | 'playing' | 'paused';

export interface PlayerEvents {
	playing: [];
	paused: [];
	/** Waiting for the source, or for the connection to the call. */
	buffering: [];
	/** Played to the end. Not after `stop()`. */
	ended: [];
	/** It broke off for good. If it never starts, only `play()` rejects. */
	error: [error: PlayerError];
}

const PACKET_MS = 20;
const SOUND_BITRATE = 128_000;
/** Without anything new from the source for this long, open it again. */
const SILENCE_MS = 20_000;
const RETRY_MS = [1000, 2000, 4000, 8000, 15_000, 30_000];
const MAX_RETRIES = 8;
/** After playing for so long, earlier failures don't count anymore. */
const STEADY_MS = 30_000;
const NETWORK = 'http,https,tcp,tls,crypto';

interface Session {
	/** Waiting to open the source again. */
	retry?: NodeJS.Timeout;
	/** ffmpeg's arguments up to `-i`, given where to start. */
	input(start: number, tolerant: boolean): string[];
	env?: Record<string, string>;
	stream?: Readable;
	options: PlayOptions;
	remote: boolean;
	seekable: boolean;
	anyInput: boolean;
	picture?: Picture;
	sound: boolean;
	/** Set once ffmpeg refused a playlist for the names in it. */
	tolerant: boolean;
	live: boolean;
	duration: number | null;
	paused: boolean;
	decoded?: Decoded;
	playout?: Playout;
	/** Readers waiting for room. */
	waiting: (() => void)[];
	lastData: number;
	playingSince: number;
	failures: number;
	started?: { resolve(): void; reject(error: PlayerError): void };
	timers: Set<ReturnType<typeof setTimeout>>;
}

export class Player extends EventEmitter<PlayerEvents> {
	private session: Session | null = null;
	private current: PlayerState = 'idle';
	private readonly outputs = new Map<Kind, Promise<Output>>();
	private readonly ready = new Map<Kind, Output>();
	private encoder: OpusScript | null = null;
	private loudness = 1;
	/** What the last packet was played at, to get to a new volume smoothly. */
	private lastLoudness = 1;
	private tickTimer?: ReturnType<typeof setTimeout>;

	constructor(private readonly call: Call) {
		super();
		call.on('reconnecting', () => {
			const { session } = this;
			// Live streams go on without us, a film waits.
			if (!session?.playout || session.live) return;
			session.playout.hold('offline');
			this.tell(session);
		});
		call.on('reconnected', () => {
			this.session?.playout?.release('offline');
			this.tick();
		});
		call.on('closed', () => {
			const error = new PlayerError('left', 'The bot is not in the call anymore');
			if (this.session) this.drop(this.session, error);
			void this.closeOutputs();
		});
	}

	get state(): PlayerState {
		return this.current;
	}
	/** In milliseconds. */
	get position(): number {
		return Math.max(0, this.session?.playout?.position ?? 0);
	}
	/** In milliseconds. Null for live streams, and until known. */
	get duration(): number | null {
		return this.session?.duration ?? null;
	}
	get isLive(): boolean {
		return this.session?.live ?? false;
	}
	/** 1 is as loud as the source. */
	get volume(): number {
		return this.loudness;
	}

	/** From 0 to 2. Works right away. */
	setVolume(volume: number): void {
		if (!(volume >= 0 && volume <= 2)) throw new RangeError('The volume goes from 0 to 2');
		this.loudness = volume;
	}

	/**
	 * Plays this instead of whatever is on. Resolves when it starts, and
	 * rejects with a `PlayerError` if it can't.
	 */
	async play(source: PlaySource, options: PlayOptions = {}): Promise<void> {
		if (this.session) this.drop(this.session, new PlayerError('stopped', 'Something else came on'));
		const { width = 1280, height = 720, fps = 30, bitrate = 2_500_000 } = options;
		const session: Session = {
			input: () => [],
			options,
			remote: false,
			seekable: false,
			anyInput: false,
			picture: options.audioOnly ? undefined : { width, height, fps, bitrate },
			sound: true,
			tolerant: false,
			live: false,
			duration: null,
			paused: false,
			waiting: [],
			lastData: performance.now(),
			playingSince: 0,
			failures: 0,
			timers: new Set()
		};
		this.session = session;
		const started = new Promise<void>((resolve, reject) => (session.started = { resolve, reject }));
		// `prepare` may take a while, and `started` may fail during that.
		started.catch(() => {});
		this.set('buffering');
		try {
			await this.prepare(session, source);
			if (this.session === session) this.launch(session, options.start ?? 0);
		} catch (error) {
			// Unless something else came on, which the outputs are for now.
			if (this.session === session) this.fail(session, error as PlayerError);
		}
		return started;
	}

	/** A live stream comes back at the present, anything else where it was. */
	pause(): void {
		const { session } = this;
		if (!session || session.paused) return;
		session.paused = true;
		session.playout?.hold('paused');
		if (session.live && session.remote) this.kill(session);
		this.set('paused');
	}

	resume(): void {
		const { session } = this;
		if (!session?.paused) return;
		session.paused = false;
		session.lastData = performance.now();
		this.set('buffering');
		if (session.decoded) {
			session.playout?.release('paused');
			this.tick();
		} else if (session.playout) {
			this.launch(session, session.playout.position);
		}
	}

	async stop(): Promise<void> {
		if (this.session) this.drop(this.session, new PlayerError('stopped', 'Stopped'));
		await this.closeOutputs();
	}

	/** To a position in milliseconds. Only for files and recordings. */
	seek(position: number): void {
		const { session } = this;
		if (!session?.seekable || session.duration === null || session.live) {
			throw new PlayerError('not_seekable', 'This can only be played from start to end');
		}
		this.kill(session);
		for (const timer of session.timers) clearTimeout(timer);
		session.timers.clear();
		if (!session.paused) this.set('buffering');
		this.launch(session, Math.min(Math.max(0, position), session.duration));
	}

	private async prepare(session: Session, source: PlaySource): Promise<void> {
		const { options } = session;
		if (typeof source === 'string' || source instanceof URL) {
			const checked = await checkSource(source, options);
			const { remote } = checked;
			const gated = remote && !options.allowLocal;
			const input = gated ? throughGate(checked.input) : checked.input;
			session.remote = remote;
			session.seekable = true;
			if (gated) {
				session.env = { http_proxy: await gateAddress(), no_proxy: '' };
			}
			session.input = (start, tolerant) => [
				...['-protocol_whitelist', gated ? GATED : remote ? NETWORK : 'file,crypto'],
				...(remote
					? [
							...['-rw_timeout', '15000000', '-reconnect', '1', '-reconnect_streamed', '1'],
							...['-reconnect_delay_max', '5'],
							...(options.userAgent ? ['-user_agent', options.userAgent] : [])
						]
					: []),
				// It can't open files whatever they are called, so any name will do.
				...(tolerant ? ['-allowed_extensions', 'ALL', '-extension_picky', '0'] : []),
				...(start > 0 ? ['-ss', (start / 1000).toFixed(3)] : []),
				...['-i', input]
			];
		} else if ('input' in source) {
			session.input = () => source.input;
			session.anyInput = true;
		} else {
			session.stream = source;
			session.input = () => ['-protocol_whitelist', 'pipe,crypto', '-i', 'pipe:0'];
		}
	}

	private launch(session: Session, start: number): void {
		const { picture, sound, stream, env, anyInput, options } = session;
		const { ffmpeg } = options;
		clearTimeout(session.retry);
		const from = session.live ? 0 : start;
		const input = session.input(from, session.tolerant);
		const decoded = runFfmpeg({ input, picture, sound, anyInput, stream, env, ffmpeg });
		session.decoded = decoded;
		session.lastData = performance.now();
		void decoded.duration.then((duration) => {
			if (session.decoded !== decoded) return;
			session.duration = duration;
			session.live = options.live ?? (session.remote && duration === null);
			const playout = new Playout({
				start,
				live: session.live,
				tracks: {
					...(picture && { video: 1000 / picture.fps }),
					...(sound && { audio: PACKET_MS })
				},
				send: (kind, data, at) => this.send(kind, data, at)
			});
			session.playout = playout;
			playout.hold('outputs');
			if (session.paused) playout.hold('paused');
			if (!this.call.isConnected && !session.live) playout.hold('offline');
			if (decoded.video) void this.read(session, decoded, playout, 'video', decoded.video, start);
			if (decoded.audio) void this.read(session, decoded, playout, 'audio', decoded.audio, start);
		});
		this.watch(session, decoded);
	}

	private async read(
		session: Session,
		decoded: Decoded,
		playout: Playout,
		kind: Kind,
		frames: AsyncIterable<Encoded>,
		start: number
	): Promise<void> {
		let any = false;
		try {
			for await (const { data, time } of frames) {
				if (session.decoded !== decoded) return;
				session.lastData = performance.now();
				playout.push(kind, { data, time: start + time });
				if (!any) void this.openOutputs(session, playout);
				any = true;
				if (!playout.running) this.tick();
				while (!playout.hasRoom(kind) && session.decoded === decoded) {
					await new Promise<void>((resolve) => session.waiting.push(resolve));
				}
			}
		} catch {
			// The pipe broke, which `exited` explains.
		}
		if (session.decoded !== decoded) return;
		playout.finish(kind);
		this.tick();
	}

	/** Shares what the source has, and stops sharing what it hasn't. */
	private async openOutputs(session: Session, playout: Playout): Promise<void> {
		const { picture, sound } = session;
		try {
			if (!picture) await this.closeOutput('video');
			if (!sound) await this.closeOutput('audio');
			if (this.session !== session || session.playout !== playout) return;
			await Promise.all([
				picture && this.openOutput('video', () => this.call.publishVideo(picture)),
				sound && this.openOutput('audio', () => this.call.publishAudio())
			]);
		} catch (error) {
			if (this.session !== session) return;
			this.fail(session, new PlayerError('left', (error as Error).message));
			return;
		}
		playout.release('outputs');
		this.tick();
	}

	private async openOutput(kind: Kind, open: () => Promise<Output>): Promise<void> {
		let output = this.outputs.get(kind);
		if (!output) {
			output = open();
			this.outputs.set(kind, output);
			output.catch(() => this.outputs.delete(kind));
		}
		const opened = await output;
		if (this.outputs.get(kind) === output) this.ready.set(kind, opened);
	}

	private async closeOutput(kind: Kind): Promise<void> {
		const output = this.outputs.get(kind);
		this.outputs.delete(kind);
		this.ready.delete(kind);
		await (await output?.catch(() => undefined))?.close();
	}

	private async closeOutputs(): Promise<void> {
		this.encoder?.delete();
		this.encoder = null;
		await Promise.all([this.closeOutput('video'), this.closeOutput('audio')]);
	}

	private send(kind: Kind, data: Buffer, at: number): void {
		const output = this.ready.get(kind);
		if (!output) return;
		output.write(kind === 'audio' ? this.encode(data) : data, at);
	}

	private encode(pcm: Buffer): Buffer {
		if (!this.encoder) {
			this.encoder = new OpusScript(48_000, 2, OpusScript.Application.AUDIO);
			this.encoder.setBitrate(SOUND_BITRATE);
			// Enough about each packet in the next one to fill in for a lost one.
			this.encoder.encoderCTL(4012, 1);
			this.encoder.encoderCTL(4014, 5);
		}
		if (this.loudness !== 1 || this.lastLoudness !== 1) pcm = this.scale(pcm);
		return this.encoder.encode(pcm, 48 * PACKET_MS);
	}

	private scale(pcm: Buffer): Buffer {
		const out = Buffer.allocUnsafe(pcm.length);
		const step = (this.loudness - this.lastLoudness) / pcm.length;
		for (let at = 0; at < pcm.length; at += 2) {
			const sample = pcm.readInt16LE(at) * (this.lastLoudness + step * at);
			out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sample))), at);
		}
		this.lastLoudness = this.loudness;
		return out;
	}

	private tick(): void {
		clearTimeout(this.tickTimer);
		const { session } = this;
		const playout = session?.playout;
		if (!session?.decoded || !playout) return;
		const next = playout.tick();
		for (const resume of session.waiting.splice(0)) resume();
		if (next === 'ended') {
			void this.finished(session, session.decoded);
			return;
		}
		this.tell(session);
		// Someone listening may have changed everything.
		if (this.session !== session || next === 'waiting') return;
		this.tickTimer = setTimeout(() => this.tick(), next);
	}

	/** ffmpeg is through, one way or another. */
	private async finished(session: Session, decoded: Decoded): Promise<void> {
		let problem: string | null;
		try {
			problem = await decoded.exited;
		} catch (error) {
			if (session.decoded === decoded) this.fail(session, error as PlayerError);
			return;
		}
		if (session.decoded !== decoded) return;
		session.decoded = undefined;
		const at = session.playout?.position ?? 0;

		if (problem && !session.playingSince) {
			const { video, audio } = decoded.found();
			const picture = video ? session.picture : undefined;
			const sound = audio && session.sound;
			const less = picture !== session.picture || sound !== session.sound;
			const picky = !session.tolerant && /allowed_(segment_)?extensions/.test(problem);
			if ((less && (picture || sound) && !session.stream) || (picky && session.remote)) {
				if (less && (picture || sound)) Object.assign(session, { picture, sound });
				session.tolerant ||= picky;
				this.launch(session, at);
				return;
			}
		}
		if (!problem && !session.live) {
			this.drop(session);
			this.emit('ended');
			// Unless something new was put on just now.
			if (!this.session) await this.closeOutputs();
			return;
		}
		problem ??= 'the stream ended';
		if (!session.remote || !session.playingSince || session.failures >= MAX_RETRIES) {
			this.fail(session, new PlayerError('source_failed', `This can't be played: ${problem}`));
			return;
		}
		const wait = RETRY_MS[Math.min(session.failures++, RETRY_MS.length - 1)];
		this.set('buffering');
		session.retry = this.later(session, wait, () => {
			// Otherwise `resume` does it.
			if (!session.paused) this.launch(session, at);
		});
	}

	/** Some servers just stop talking, and ffmpeg waits for them. */
	private watch(session: Session, decoded: Decoded): void {
		this.later(session, 1000, () => {
			if (session.decoded !== decoded) return;
			const now = performance.now();
			const { playingSince, playout, paused, remote } = session;
			if (playout?.running && now - playingSince > STEADY_MS) session.failures = 0;
			const starved = playout ? playout.starved : !paused;
			if (remote && starved && now - session.lastData > SILENCE_MS) {
				decoded.kill('the server stopped answering');
			}
			this.watch(session, decoded);
		});
	}

	private later(session: Session, ms: number, run: () => void): NodeJS.Timeout {
		const timer = setTimeout(() => {
			session.timers.delete(timer);
			if (this.session === session) run();
		}, ms);
		session.timers.add(timer);
		return timer;
	}

	private kill(session: Session): void {
		const { decoded } = session;
		session.decoded = undefined;
		decoded?.kill();
		clearTimeout(this.tickTimer);
		session.playout?.hold('gone');
		for (const resume of session.waiting.splice(0)) resume();
	}

	private fail(session: Session, error: PlayerError): void {
		const wasStarted = !session.started;
		this.drop(session, error);
		void this.closeOutputs();
		if (wasStarted) this.emit('error', error);
	}

	private drop(session: Session, why?: PlayerError): void {
		if (this.session !== session) return;
		this.kill(session);
		for (const timer of session.timers) clearTimeout(timer);
		clearTimeout(this.tickTimer);
		this.session = null;
		this.set('idle');
		// Too short to ever play is still played.
		if (why) session.started?.reject(why);
		else session.started?.resolve();
		session.started = undefined;
	}

	private tell(session: Session): void {
		if (session.paused) return;
		if (!session.playout?.running) return this.set('buffering');
		if (this.current === 'playing') return;
		session.playingSince = performance.now();
		session.started?.resolve();
		session.started = undefined;
		this.set('playing');
	}

	private set(state: PlayerState): void {
		if (this.current === state) return;
		this.current = state;
		if (state !== 'idle') this.emit(state);
	}
}
