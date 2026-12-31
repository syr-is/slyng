/** Plays files and streams into a call. */

import { EventEmitter } from 'node:events';
import OpusScript from 'opusscript';
import {
	STREAM_LIMITS,
	type StreamPicture,
	type StreamSound,
	type StreamSubtitles
} from '@slyng/call-keys';
import type { Call, Output } from './call';
import type { Encoded } from './containers';
import { PictureEncoder } from './encoder';
import {
	ENCODERS,
	PICKY,
	runFfmpeg,
	runOnce,
	type Decoded,
	type Picture,
	type RawSize,
	type Version
} from './ffmpeg';
import type { VideoCodec } from './frame-crypto';
import { openInput, type Input, type PlaySource, type SourceOptions } from './input';
import { PlayerError } from './player-error';
import { Playout } from './playout';
import { StreamSender } from './stream';
import { loadSubtitles, readCues, textAt, type Cue } from './subtitles';

export type { PlaySource };

export interface PictureOptions {
	codec: VideoCodec;
	/** The picture is made to fit in this, never bigger. Default 1280 by 720. */
	width?: number;
	height?: number;
	/** Default 30. */
	fps?: number;
	/** Bits per second. Default 2.5 million. */
	bitrate?: number;
}

/** What viewers see in the menu. All of it can be left out. */
interface Named<Kind> {
	/** Such as `en` or `pt-BR`. */
	language?: string;
	label?: string;
	kind?: Kind;
}

/** Which one of the source, as `probe()` numbers them. */
export interface SoundOptions extends Named<StreamSound['kind']> {
	index: number;
}

/** One of the source, or a file or address of its own, such as an `.srt` file. */
export type SubtitleOptions = Named<StreamSubtitles['kind']> &
	({ index: number } | { source: string | URL });

export interface PlayOptions extends SourceOptions {
	/**
	 * Versions of the picture for each viewer's app to choose from, instead of
	 * the one that `width`, `height`, `fps` and `bitrate` describe.
	 */
	video?: PictureOptions[];
	/** Sound tracks to choose from, the usual one first. Default the first there is. */
	audio?: SoundOptions[];
	/** Subtitles to choose from. They have to be text. */
	subtitles?: SubtitleOptions[];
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
/** Older sound than this is of no use anymore. */
const LATE_MS = 500;
const PICTURE = 'picture';

const MIMES: Record<VideoCodec, string> = {
	vp8: 'video/VP8',
	vp9: 'video/VP9;profile-id=0',
	h264: 'video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f'
};

/** A version of the picture, for as long as it is offered. */
interface Offered {
	version: Version;
	output?: Output;
	encoder?: PictureEncoder;
	watched: boolean;
}

interface Sound {
	options: Partial<SoundOptions>;
	output?: Output;
	encoder?: OpusScript;
	/** What the last packet was played at, to get to a new volume smoothly. */
	loudness: number;
}

interface Subtitles {
	options: SubtitleOptions;
	cues: Cue[];
}

interface Session {
	/** Waiting to open the source again. */
	retry?: NodeJS.Timeout;
	input: Input;
	options: PlayOptions;
	/** What the source is made to fit. Unset for sound only. */
	picture?: Picture;
	versions: Offered[];
	sounds: Sound[];
	subtitles: Subtitles[];
	/** Set while it is shared in the call. */
	sender?: StreamSender;
	/** The viewers know what there is. */
	sharing: boolean;
	size?: RawSize;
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

const even = (size: number) => Math.max(2, Math.round(size / 2) * 2);

function readVersion({ codec, fps = 30, bitrate = 2_500_000, ...box }: PictureOptions): Version {
	if (!(codec in ENCODERS)) throw new RangeError(`There is no format called ${codec}`);
	const height = box.height ?? (box.width ? even((box.width * 9) / 16) : 720);
	return { codec, width: box.width ?? even((height * 16) / 9), height, fps, bitrate };
}

/** In the shape the picture already has, and never bigger. */
function fitted(version: Version, { width, height }: RawSize): Version {
	const scale = Math.min(1, version.width / width, version.height / height);
	return { ...version, width: even(width * scale), height: even(height * scale) };
}

export class Player extends EventEmitter<PlayerEvents> {
	private session: Session | null = null;
	private current: PlayerState = 'idle';
	/** What isn't shared anymore, or won't be in a moment. */
	private closing: Promise<unknown> = Promise.resolve();
	private loudness = 1;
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
		const { video, audio = [{}], subtitles = [], width = 1280, height = 720 } = options;
		const single = { codec: 'vp8' as const, width, height, fps: options.fps };
		const versions = options.audioOnly
			? []
			: (video ?? [{ ...single, bitrate: options.bitrate }]).map(readVersion);
		// The biggest one tells the shape, and the others are made from it.
		const [biggest] = [...versions].sort((a, b) => b.width * b.height - a.width * a.height);
		const session: Session = {
			input: { args: () => [], remote: false, seekable: false, anyInput: false },
			options,
			picture: biggest && { ...biggest, fps: Math.max(...versions.map((v) => v.fps)) },
			versions: versions.map((version) => ({ version, watched: true })),
			sounds: audio.map((track) => ({ options: track, loudness: this.loudness })),
			subtitles: subtitles.map((track) => ({ options: track, cues: [] })),
			sharing: false,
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
			session.input = await this.prepare(session, source);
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
		if (session.live && session.input.remote) this.kill(session);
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
		await this.closing;
	}

	/** To a position in milliseconds. Only for files and recordings. */
	seek(position: number): void {
		const { session } = this;
		if (!session?.input.seekable || session.duration === null || session.live) {
			throw new PlayerError('not_seekable', 'This can only be played from start to end');
		}
		this.kill(session);
		for (const timer of session.timers) clearTimeout(timer);
		session.timers.clear();
		if (!session.paused) this.set('buffering');
		this.launch(session, Math.min(Math.max(0, position), session.duration));
	}

	/** Everything that can be known to be wrong before opening the source. */
	private async prepare(session: Session, source: PlaySource): Promise<Input> {
		const { options, versions, sounds, subtitles } = session;
		const { video: pictures, audio, subtitles: texts } = STREAM_LIMITS;
		if (versions.length > pictures || sounds.length > audio || subtitles.length > texts) {
			const most = `${pictures} pictures, ${audio} sound tracks and ${texts} subtitles`;
			throw new PlayerError('too_many_tracks', `A stream can have ${most}`);
		}
		const input = await openInput(source, options);
		if (versions.length) {
			const { out } = await runOnce(options.ffmpeg ?? 'ffmpeg', ['-hide_banner', '-encoders']);
			for (const { codec } of versions.map(({ version }) => version)) {
				if (out.includes(` ${ENCODERS[codec]} `)) continue;
				const without = `this ffmpeg comes without ${ENCODERS[codec]}`;
				throw new PlayerError('encoder_missing', `${codec} can't be made: ${without}`);
			}
		}
		await Promise.all(
			subtitles.map(async (track) => {
				if ('source' in track.options) {
					track.cues = await loadSubtitles(track.options.source, options);
				} else if ((track.options as { text?: boolean }).text === false) {
					throw new PlayerError('subtitles_not_text', 'These subtitles are pictures, not text');
				}
			})
		);
		return input;
	}

	private launch(session: Session, start: number): void {
		const { picture, sounds, subtitles, options, input } = session;
		clearTimeout(session.retry);
		this.stopEncoders(session);
		const inside = subtitles.filter(({ options }) => 'index' in options);
		for (const track of inside) track.cues = [];
		const { stream, env, anyInput } = input;
		const decoded = runFfmpeg({
			input: input.args(session.live ? 0 : start, session.tolerant),
			picture,
			sounds: sounds.map(({ options }) => options.index ?? null),
			subtitles: inside.map(({ options }) => ('index' in options ? options.index : 0)),
			anyInput,
			stream,
			env,
			ffmpeg: options.ffmpeg
		});
		session.decoded = decoded;
		session.lastData = performance.now();
		void decoded.duration.then((duration) => {
			if (session.decoded !== decoded) return;
			session.duration = duration;
			session.live = options.live ?? (input.remote && duration === null);
			const names = sounds.map((_, i) => `sound ${i}`);
			const playout = new Playout({
				start,
				live: session.live,
				tracks: {
					...(picture && { [PICTURE]: 1000 / picture.fps }),
					...Object.fromEntries(names.map((name) => [name, PACKET_MS]))
				},
				bulky: PICTURE,
				send: (name, item, at) => {
					if (name !== PICTURE) this.sendSound(sounds[names.indexOf(name)], item, at);
					else for (const { encoder } of session.versions) encoder?.show(item.time, at);
				}
			});
			session.playout = playout;
			playout.hold('outputs');
			if (session.paused) playout.hold('paused');
			if (!this.call.isConnected && !session.live) playout.hold('offline');
			const read = (name: string, frames: AsyncIterable<Encoded>) =>
				void this.read(session, decoded, playout, name, frames, start);
			if (decoded.pictures) read(PICTURE, decoded.pictures);
			decoded.sounds.forEach((frames, i) => read(names[i], frames));
			inside.forEach((track, i) => {
				void this.readSubtitles(session, decoded, track, readCues(decoded.subtitles[i]), start);
			});
		});
		this.watch(session, decoded);
	}

	private async readSubtitles(
		session: Session,
		decoded: Decoded,
		track: Subtitles,
		cues: AsyncIterable<Cue>,
		start: number
	): Promise<void> {
		try {
			for await (const cue of cues) {
				if (session.decoded !== decoded) return;
				const now = session.playout?.position ?? 0;
				track.cues = track.cues.filter(({ end }) => end > now);
				track.cues.push({ ...cue, start: start + cue.start, end: start + cue.end });
			}
		} catch {
			// The pipe broke, which `exited` explains.
		}
	}

	private async read(
		session: Session,
		decoded: Decoded,
		playout: Playout,
		name: string,
		frames: AsyncIterable<Encoded>,
		start: number
	): Promise<void> {
		let any = false;
		try {
			for await (const { data, time } of frames) {
				if (session.decoded !== decoded) return;
				session.lastData = performance.now();
				const item = { data, time: start + time };
				if (playout.push(name, item) && name === PICTURE) {
					for (const { encoder } of session.versions) encoder?.feed(item);
				}
				if (!any) void this.share(session, decoded, playout);
				any = true;
				if (!playout.running) this.tick();
				while (!playout.hasRoom(name) && session.decoded === decoded) {
					await new Promise<void>((resolve) => session.waiting.push(resolve));
				}
			}
		} catch {
			// The pipe broke, which `exited` explains.
		}
		if (session.decoded !== decoded) return;
		playout.finish(name);
		this.tick();
	}

	/** Offers what the source has in the call, once we know that it does. */
	private async share(session: Session, decoded: Decoded, playout: Playout): Promise<void> {
		const size = await decoded.size;
		if (session.decoded !== decoded || (session.picture && !size)) return;
		session.size = size ?? undefined;
		this.encodeWatched(session);
		if (!session.sender) {
			session.sender = new StreamSender(this.call);
			try {
				await this.closing;
				await this.publish(session, session.sender);
			} catch (error) {
				if (this.session === session) {
					this.fail(session, new PlayerError('left', (error as Error).message));
				}
				return;
			}
		}
		// It may have moved on to another part of the source meanwhile.
		if (session.sharing) session.playout?.release('outputs');
		this.tick();
	}

	private async publish(session: Session, sender: StreamSender): Promise<void> {
		const { versions, sounds, subtitles, size } = session;
		const about = ({ language = 'und', label = '' }: Named<unknown>) => ({ language, label });
		const video = versions.map(async (offered, i): Promise<StreamPicture> => {
			const { codec, width, height, fps, bitrate } = fitted(offered.version, size!);
			const track = sender.trackName(`v${i + 1}`);
			const picture = { width, height, bitrate };
			const output = await this.call.publishVideo({
				...picture,
				codec,
				name: track,
				onWatched: (watched) => {
					offered.watched = watched;
					this.encodeWatched(session);
				}
			});
			this.keep(session, offered, output);
			return { ...picture, track, mime: MIMES[codec], fps };
		});
		const audio = sounds.map(async (sound, i): Promise<StreamSound> => {
			const track = sender.trackName(`a${i + 1}`);
			this.keep(session, sound, await this.call.publishAudio({ name: track }));
			return { track, ...about(sound.options), kind: sound.options.kind ?? 'main' };
		});
		const offer = {
			video: await Promise.all(video),
			audio: await Promise.all(audio),
			subtitles: subtitles.map(({ options }, i) => {
				return { id: `s${i + 1}`, ...about(options), kind: options.kind ?? 'subtitles' };
			})
		};
		if (this.session !== session) return;
		sender.start(offer);
		session.sharing = true;
	}

	/** Unless it was stopped in the meantime. */
	private keep(session: Session, of: { output?: Output }, output: Output): void {
		if (this.session === session) of.output = output;
		else void output.close();
	}

	/** Encodes what somebody watches, and nothing else. */
	private encodeWatched(session: Session): void {
		const { size, playout, versions, options } = session;
		if (this.session !== session || !session.decoded || !size || !playout) return;
		for (const offered of versions) {
			if (!offered.watched) {
				offered.encoder?.stop();
				offered.encoder = undefined;
			} else if (!offered.encoder) {
				offered.encoder = new PictureEncoder(
					size,
					fitted(offered.version, size),
					(data, at) => offered.output?.write(data, at),
					(reason) => {
						if (this.session !== session) return;
						const { codec } = offered.version;
						const message = `The ${codec} picture can't be made: ${reason}`;
						this.fail(session, new PlayerError('source_failed', message));
					},
					options.ffmpeg
				);
				for (const item of playout.queued(PICTURE)) offered.encoder.feed(item);
			}
		}
	}

	private stopEncoders({ versions }: Session): void {
		for (const offered of versions) {
			offered.encoder?.stop();
			offered.encoder = undefined;
		}
	}

	private sendSound(sound: Sound, { data }: Encoded, at: number): void {
		if (!sound.output || performance.now() - at > LATE_MS) return;
		sound.output.write(this.encode(sound, data), at);
	}

	private encode(sound: Sound, pcm: Buffer): Buffer {
		if (!sound.encoder) {
			sound.encoder = new OpusScript(48_000, 2, OpusScript.Application.AUDIO);
			sound.encoder.setBitrate(SOUND_BITRATE);
			// Enough about each packet in the next one to fill in for a lost one.
			sound.encoder.encoderCTL(4012, 1);
			sound.encoder.encoderCTL(4014, 5);
		}
		if (this.loudness !== 1 || sound.loudness !== 1) pcm = this.scale(sound, pcm);
		return sound.encoder.encode(pcm, 48 * PACKET_MS);
	}

	private scale(sound: Sound, pcm: Buffer): Buffer {
		const out = Buffer.allocUnsafe(pcm.length);
		const step = (this.loudness - sound.loudness) / pcm.length;
		for (let at = 0; at < pcm.length; at += 2) {
			const sample = pcm.readInt16LE(at) * (sound.loudness + step * at);
			out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sample))), at);
		}
		sound.loudness = this.loudness;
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
		session.sender?.showText((id) =>
			textAt(session.subtitles[Number(id.slice(1)) - 1].cues, playout.position)
		);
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
			const noPicture = !!session.picture && !video;
			// Those that someone chose have to be there.
			const noSound = session.sounds.length > 0 && !audio && !session.options.audio;
			const less =
				(noPicture && session.sounds.length > 0 && !noSound) ||
				(noSound && !!session.picture && video);
			const picky = !session.tolerant && PICKY.test(problem);
			if ((less && !session.input.stream) || (picky && session.input.remote)) {
				if (less && noPicture) Object.assign(session, { picture: undefined, versions: [] });
				if (less && noSound) session.sounds = [];
				session.tolerant ||= picky;
				this.launch(session, at);
				return;
			}
		}
		if (!problem && !session.live) {
			this.drop(session);
			this.emit('ended');
			return;
		}
		problem ??= 'the stream ended';
		if (!session.input.remote || !session.playingSince || session.failures >= MAX_RETRIES) {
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
			const { playingSince, playout, paused, input } = session;
			if (playout?.running && now - playingSince > STEADY_MS) session.failures = 0;
			const starved = playout ? playout.starved : !paused;
			if (input.remote && starved && now - session.lastData > SILENCE_MS) {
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
		this.stopEncoders(session);
		clearTimeout(this.tickTimer);
		session.playout?.hold('gone');
		for (const resume of session.waiting.splice(0)) resume();
	}

	private fail(session: Session, error: PlayerError): void {
		const wasStarted = !session.started;
		this.drop(session, error);
		if (wasStarted) this.emit('error', error);
	}

	private drop(session: Session, why?: PlayerError): void {
		if (this.session !== session) return;
		this.kill(session);
		for (const timer of session.timers) clearTimeout(timer);
		clearTimeout(this.tickTimer);
		this.session = null;
		this.unshare(session);
		this.set('idle');
		// Too short to ever play is still played.
		if (why) session.started?.reject(why);
		else session.started?.resolve();
		session.started = undefined;
	}

	private unshare({ sender, versions, sounds }: Session): void {
		sender?.end();
		for (const sound of sounds) sound.encoder?.delete();
		const outputs = [...versions, ...sounds].map(({ output }) => output?.close());
		this.closing = Promise.all([this.closing, ...outputs]);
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
