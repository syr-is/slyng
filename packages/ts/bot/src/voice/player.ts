/**
 * Plays files and streams into calls. A `Player` is for one call, and a
 * `Broadcast` for any number of them. What a broadcast plays is read and
 * encoded once. Each call encrypts and sends it for itself, as nothing about
 * keys or packets may be the same in two calls.
 */

import { EventEmitter } from 'node:events';
import {
	STREAM_CONTROLS,
	STREAM_LIMITS,
	type StreamAction,
	type StreamControls,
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
import { isKeyframe, type VideoCodec } from './frame-crypto';
import { openInput, type Input, type PlaySource, type SourceOptions } from './input';
import { OpusEncoder } from './opus';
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
	/**
	 * Whether this happens now: it stays with the present after a stall, and
	 * viewers can go back in it by themselves. Found out by itself.
	 */
	live?: boolean;
	/**
	 * How many minutes each viewer may go back in a live stream, for themselves.
	 * 0 is not at all. Without this, it is up to them. Nothing for anything else.
	 */
	rewind?: number;
	/**
	 * Buttons that viewers get on the picture. Pressing one only causes `control`,
	 * and you decide what comes of it. Without this there are none. `pause` and
	 * `seek` are left out for what can't do that.
	 */
	controls?: StreamControls[];
}

/** Someone pressed a button on the picture. Nothing has happened yet. */
export interface ControlPress {
	call: Call;
	/** Who it was. Check whether they may. */
	did: string;
	action: StreamAction;
	/** Where to, in milliseconds. Only for `seek`. */
	position?: number;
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
	/** `seek()` was called. It goes on from there once it has read that part. */
	seeked: [position: number];
	/** Something else was put on, or nothing is on anymore. */
	sourceChange: [source: PlaySource | null];
	/** This call gets it from now on. */
	attached: [call: Call];
	/** This call doesn't get it anymore. `error` if nobody asked for that. */
	detached: [call: Call, error: PlayerError | null];
	/** Someone in this call started to watch the picture, or the last one stopped. */
	viewers: [change: { call: Call; watching: boolean }];
	/** Someone pressed one of the `controls`. It is up to you whether they may. */
	control: [press: ControlPress];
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
/** How often a picture that stands still is sent. Every second one is a keyframe. */
const STILL_MS = 1000;
const PICTURE = 'picture';
const NO_PICTURE =
	'There is no picture from here on. Start earlier, or play only the sound of this';

const MIMES: Record<VideoCodec, string> = {
	vp8: 'video/VP8',
	vp9: 'video/VP9;profile-id=0',
	h264: 'video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f'
};

/**
 * A call that comes on later waits this long for word of what is watched there,
 * before every version is encoded just in case.
 */
const WORD_MS = 3000;

/** A version of the picture, for as long as it is offered. */
interface Offered {
	version: Version;
	encoder?: PictureEncoder;
}

interface FeedPicture {
	output?: Output;
	/** Unset while the server hasn't said so yet. */
	watched?: boolean;
	/** It has had a keyframe to build on. */
	begun: boolean;
	/** When the last picture was for. The next one can't be before it. */
	lastAt: number;
}

/**
 * The picture a paused call stands still at. It is sent again and again, for
 * those who come later or whose app takes another version.
 */
class Still {
	readonly encoders: (PictureEncoder | undefined)[] = [];
	private count = 0;

	constructor(readonly item: Encoded) {}

	/** Once more, in the versions there are encoders for. */
	repeat(): void {
		const time = this.count++ * STILL_MS;
		for (const encoder of this.encoders) {
			encoder?.feed({ data: this.item.data, time });
			encoder?.show(time, performance.now());
		}
	}

	stop(): void {
		for (const encoder of this.encoders.splice(0)) encoder?.stop();
	}
}

/** What one call gets of a session. */
interface Feed {
	call: Call;
	sender: StreamSender;
	/** For each version. */
	pictures: FeedPicture[];
	sounds: { output?: Output }[];
	/** The viewers know what there is. */
	sharing: boolean;
	/** As last told with `viewers`. */
	watching: boolean;
	/** Until it goes on, and the first picture after that is there. */
	still?: Still;
}

/** A call that gets this, also while nothing plays. */
interface Attached {
	/** For this call alone. */
	paused: boolean;
	stopListening(): void;
}

interface Sound {
	options: Partial<SoundOptions>;
	encoder?: OpusEncoder;
	/** What the last packet was played at, to get to a new volume smoothly. */
	loudness: number;
}

interface Subtitles {
	options: SubtitleOptions;
	cues: Cue[];
}

interface Session {
	source: PlaySource;
	/** Waiting to open the source again. */
	retry?: NodeJS.Timeout;
	input: Input;
	options: PlayOptions;
	/** What the source is made to fit. Unset for sound only. */
	picture?: Picture;
	versions: Offered[];
	sounds: Sound[];
	subtitles: Subtitles[];
	/** Set once it is known what there is to offer. */
	shared: boolean;
	feeds: Map<Call, Feed>;
	size?: RawSize;
	/** Set once ffmpeg refused a playlist for the names in it. */
	tolerant: boolean;
	live: boolean;
	duration: number | null;
	paused: boolean;
	decoded?: Decoded;
	/** The one whose first picture is there, which is never `decoded` right after a seek. */
	ready?: Decoded;
	playout?: Playout;
	/** Where a seek goes, until `playout` is there as well. */
	goal?: number;
	/** Readers waiting for room. */
	waiting: (() => void)[];
	/** The bare picture that was due last. */
	shown?: Encoded;
	stills: Set<Still>;
	stillTimer?: NodeJS.Timeout;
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

/** What each call is showing. One thing at a time. */
const sources = new WeakMap<Call, Playback>();
/** Calls that are about to show something else. */
const taken = new WeakSet<Call>();
/** What isn't shared in a call anymore, or won't be in a moment. */
const closings = new WeakMap<Call, Promise<unknown>>();

/** @internal What plays in this call, if anything was put on there. */
export const sourceOf = (call: Call): Playback | undefined => sources.get(call);

/** What a `Player` and a `Broadcast` have in common. */
export abstract class Playback extends EventEmitter<PlayerEvents> {
	private session: Session | null = null;
	private current: PlayerState = 'idle';
	protected readonly attached = new Map<Call, Attached>();
	private loudness = 1;
	private tickTimer?: ReturnType<typeof setTimeout>;

	/** Whether this is for one call, so that what happens there happens to all of it. */
	protected abstract readonly isForOne: boolean;

	/** Whether someone watches the picture, in this call or in any. */
	isWatched(call?: Call): boolean {
		const feeds = [...(this.session?.feeds.values() ?? [])];
		return feeds.some((feed) => feed.watching && (!call || feed.call === call));
	}

	protected show(call: Call, withCurrent = true): void {
		if (this.attached.has(call)) return;
		if (call._isNative) {
			const message = 'This call is done by @slyng/bot-media, and this is not. Use';
			throw new PlayerError('other_media', `${message} call.player or client.createBroadcast()`);
		}
		if (call.isClosed) throw new PlayerError('left', 'The bot is not in the call anymore');
		// Whoever hears that theirs is over can't take the call back before this is in it.
		if (taken.has(call)) throw new PlayerError('stopped', 'Something else came on');
		taken.add(call);
		try {
			sources.get(call)?.release(call, null);
		} finally {
			taken.delete(call);
		}
		sources.set(call, this);

		const reconnecting = () => {
			const { session } = this;
			// Live streams go on without us, a film waits.
			if (!this.isForOne || !session?.playout || session.live) return;
			session.playout.hold('offline');
			this.tell(session);
		};
		const reconnected = () => {
			this.session?.playout?.release('offline');
			this.tick();
		};
		const closed = () => {
			const error = new PlayerError('left', 'The bot is not in the call anymore');
			this.release(call, error);
		};
		call.on('reconnecting', reconnecting).on('reconnected', reconnected).on('closed', closed);
		const stopListening = () => {
			call.off('reconnecting', reconnecting).off('reconnected', reconnected).off('closed', closed);
		};
		this.attached.set(call, { paused: false, stopListening });
		this.emit('attached', call);
		const { session } = this;
		if (withCurrent && session?.shared && this.attached.has(call) && !session.feeds.has(call)) {
			void this.offer(session, call);
		}
	}

	protected release(call: Call, error: PlayerError | null): void {
		const attached = this.attached.get(call);
		if (!attached) return;
		attached.stopListening();
		this.attached.delete(call);
		if (sources.get(call) === this) sources.delete(call);
		const { session } = this;
		const feed = session?.feeds.get(call);
		if (this.isForOne) {
			// What only this call could show has no use without it. Last, since someone who
			// hears of it may want to play the next thing.
			const why = error ?? new PlayerError('stopped', 'Something else came on');
			if (session) this.drop(session, why);
		} else if (session && feed) {
			session.feeds.delete(call);
			this.unshare(feed);
			this.encodeWatched(session);
			this.begin(session);
		}
		this.emit('detached', call, error);
	}

	/** @internal For one call of several. The others don't notice. */
	_pauseIn(call: Call, paused: boolean): void {
		const attached = this.attached.get(call);
		if (!attached || attached.paused === paused) return;
		attached.paused = paused;
		const { session } = this;
		// It goes on with what is on by then, which needs a keyframe.
		for (const picture of session?.feeds.get(call)?.pictures ?? []) picture.begun = false;
		if (session) this.encodeWatched(session);
		session?.feeds.get(call)?.sender.sendState();
	}

	/** @internal */
	_isPausedIn(call: Call): boolean {
		return this.current === 'paused' || !!this.attached.get(call)?.paused;
	}

	/** Those that get something right now. */
	private activeFeeds(session: Session): Feed[] {
		return [...session.feeds.values()].filter(({ call }) => !this.attached.get(call)?.paused);
	}

	get state(): PlayerState {
		return this.current;
	}
	/** What `play()` was given. An address may have a password in it. */
	get source(): PlaySource | null {
		return this.session?.source ?? null;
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
	/** Whether `seek()` works with what is on. Not for live streams, nor before it starts. */
	get canSeek(): boolean {
		const { session } = this;
		return !!session?.input.seekable && session.duration !== null && !session.live;
	}
	/**
	 * Whether `pause()` works with what is on. Something live can only be paused
	 * if it has an address to open again at the present.
	 */
	get canPause(): boolean {
		const { session } = this;
		return !!session && (!session.live || session.input.remote);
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
		if (this.session) {
			this.drop(this.session, new PlayerError('stopped', 'Something else came on'), true);
		}
		const { video, audio = [{}], subtitles = [], width = 1280, height = 720 } = options;
		if (options.rewind !== undefined && !(options.rewind >= 0 && options.rewind < Infinity)) {
			throw new RangeError(
				'The minutes to go back can only be a number from 0. Without it, it is up to the viewer'
			);
		}
		const unknown = options.controls?.find((control) => !STREAM_CONTROLS.includes(control));
		if (unknown !== undefined) throw new RangeError(`There is no control called ${unknown}`);
		const single = { codec: 'vp8' as const, width, height, fps: options.fps };
		const versions = options.audioOnly
			? []
			: (video ?? [{ ...single, bitrate: options.bitrate }]).map(readVersion);
		// The biggest one tells the shape, and the others are made from it.
		const [biggest] = [...versions].sort((a, b) => b.width * b.height - a.width * a.height);
		const session: Session = {
			source,
			input: { args: () => [], remote: false, seekable: false, anyInput: false },
			options,
			picture: biggest && { ...biggest, fps: Math.max(...versions.map((v) => v.fps)) },
			versions: versions.map((version) => ({ version })),
			sounds: audio.map((track) => ({ options: track, loudness: this.loudness })),
			subtitles: subtitles.map((track) => ({ options: track, cues: [] })),
			shared: false,
			feeds: new Map(),
			tolerant: false,
			live: false,
			duration: null,
			paused: false,
			waiting: [],
			stills: new Set(),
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
		this.emit('sourceChange', source);
		try {
			session.input = await this.prepare(session, source);
			if (this.session === session) this.launch(session, options.start ?? 0);
		} catch (error) {
			// Unless something else came on, which the outputs are for now.
			if (this.session === session) this.fail(session, error as PlayerError);
		}
		return started;
	}

	/**
	 * A live stream comes back at the present, anything else where it was.
	 * Throws `not_pausable` if neither is possible.
	 */
	pause(): void {
		const { session } = this;
		if (!session || session.paused) return;
		if (!this.canPause) {
			throw new PlayerError('not_pausable', "This is live and can't be opened again later");
		}
		session.paused = true;
		session.playout?.hold('paused');
		if (session.live && session.input.remote) this.kill(session);
		// They are ahead already. It goes on with new ones, from a keyframe.
		this.stopEncoders(session);
		for (const { pictures } of session.feeds.values()) {
			for (const picture of pictures) picture.begun = false;
		}
		this.keepStill(session);
		this.set('paused');
	}

	resume(): void {
		const { session } = this;
		if (!session?.paused) return;
		session.paused = false;
		session.lastData = performance.now();
		this.set('buffering');
		if (session.decoded) {
			this.encodeWatched(session);
			session.playout?.release('paused');
			this.tick();
		} else if (session.playout) {
			this.launch(session, session.playout.position);
		}
	}

	async stop(): Promise<void> {
		if (this.session) this.drop(this.session, new PlayerError('stopped', 'Stopped'));
		await Promise.all([...this.attached.keys()].map((call) => closings.get(call)));
	}

	/** To a position in milliseconds. Only for files and recordings. */
	seek(position: number): void {
		const { session } = this;
		if (!session || !this.canSeek) {
			throw new PlayerError('not_seekable', 'This can only be played from start to end');
		}
		this.kill(session);
		for (const timer of session.timers) clearTimeout(timer);
		session.timers.clear();
		const to = Math.min(Math.max(0, position), session.duration!);
		session.goal = to;
		// Otherwise `set` tells the viewers.
		if (session.paused || this.current === 'buffering') this.sendState(session);
		if (!session.paused) this.set('buffering');
		this.launch(session, to);
		this.emit('seeked', to);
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
		session.shown = undefined;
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
					if (name !== PICTURE) this.sendSound(session, names.indexOf(name), item, at);
					else {
						session.shown = item;
						for (const { encoder } of session.versions) encoder?.show(item.time, at);
					}
				}
			});
			session.playout = playout;
			session.goal = undefined;
			playout.hold('outputs');
			if (session.paused) playout.hold('paused');
			const isAway = [...this.attached.keys()].some((call) => !call.isConnected);
			if (this.isForOne && isAway && !session.live) playout.hold('offline');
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
					// ffmpeg gets to the first picture only if we go on with the sound.
					if (!session.shared && session.picture && !playout.queued(PICTURE).length) {
						if (!playout.isAlone(name)) break;
						this.fail(session, new PlayerError('source_failed', NO_PICTURE));
						return;
					}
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

	/** Offers what the source has in the calls, once we know that it does. */
	private async share(session: Session, decoded: Decoded, playout: Playout): Promise<void> {
		// After a seek there may be no picture left to come, but there is still sound.
		if (session.playout === playout) this.begin(session);
		const size = await decoded.size;
		if (session.decoded !== decoded) return;
		if (session.picture && !size) {
			// After a seek it goes on with the sound, but this can't even be offered.
			if (!session.shared) this.fail(session, new PlayerError('source_failed', NO_PICTURE));
			return;
		}
		session.size = size ?? undefined;
		session.ready = decoded;
		if (!session.shared) {
			session.shared = true;
			for (const call of this.attached.keys()) void this.offer(session, call);
		}
		this.encodeWatched(session);
		if (session.playout === playout) this.begin(session);
	}

	/** The beginning waits until the first call can show it. Later ones join in. */
	private begin(session: Session): void {
		if (this.session !== session || !session.shared) return;
		const feeds = [...session.feeds.values()];
		if (!feeds.length || feeds.some(({ sharing }) => sharing)) session.playout?.release('outputs');
		this.tick();
	}

	private async offer(session: Session, call: Call): Promise<void> {
		// At first nothing tells yet which ones are needed, and all are.
		const isLate = session.versions.some(({ encoder }) => encoder);
		const watched = isLate ? undefined : true;
		const feed: Feed = {
			call,
			sender: new StreamSender(call, {
				state: () => this.stateIn(session, call),
				pressed: (did, action, position) => {
					const where = position === undefined ? {} : { position };
					this.emit('control', { call, did, action, ...where });
				}
			}),
			pictures: session.versions.map(() => ({ watched, begun: false, lastAt: 0 })),
			sounds: session.sounds.map(() => ({})),
			sharing: false,
			watching: false
		};
		session.feeds.set(call, feed);
		try {
			await closings.get(call);
			await this.publish(session, feed);
		} catch (error) {
			if (!this.isFed(session, feed)) return;
			const why = new PlayerError('left', (error as Error).message);
			if (this.isForOne) this.fail(session, why);
			else this.release(call, why);
			return;
		}
		if (!this.isFed(session, feed)) return;
		this.encodeWatched(session);
		// It may have moved on to another part of the source meanwhile.
		this.begin(session);
	}

	private stateIn(session: Session, call: Call) {
		const state = this._isPausedIn(call) ? 'paused' : this.current;
		if (this.session !== session || state === 'idle') return null;
		return { state, position: session.goal ?? this.position, duration: this.duration };
	}

	private sendState(session: Session): void {
		for (const { sender } of session.feeds.values()) sender.sendState();
	}

	/** Without those that what is on can't do. */
	private controls({ options }: Session): StreamControls[] {
		const can = { pause: this.canPause, seek: this.canSeek, next: true, previous: true };
		return STREAM_CONTROLS.filter((control) => can[control] && options.controls?.includes(control));
	}

	private isFed(session: Session, feed: Feed): boolean {
		return this.session === session && session.feeds.get(feed.call) === feed;
	}

	private async publish(session: Session, feed: Feed): Promise<void> {
		if (!this.isFed(session, feed)) return;
		const { versions, sounds, subtitles, size } = session;
		const { call, sender } = feed;
		const about = ({ language = 'und', label = '' }: Named<unknown>) => ({ language, label });
		const video = versions.map(async (offered, i): Promise<StreamPicture> => {
			const { codec, width, height, fps, bitrate } = fitted(offered.version, size!);
			const track = sender.trackName(`v${i + 1}`);
			const picture = { width, height, bitrate };
			const mine = feed.pictures[i];
			const output = await call.publishVideo({
				...picture,
				codec,
				name: track,
				onWatched: (watched) => {
					// Until it is there, this is only a guess.
					if (watched && !mine.output) return;
					if (!watched) mine.begun = false;
					mine.watched = watched;
					this.encodeWatched(session);
					this.tellViewers(session, feed);
				}
			});
			this.keep(session, feed, mine, output);
			return { ...picture, track, mime: MIMES[codec], fps };
		});
		const audio = sounds.map(async (sound, i): Promise<StreamSound> => {
			const track = sender.trackName(`a${i + 1}`);
			this.keep(session, feed, feed.sounds[i], await call.publishAudio({ name: track }));
			return { track, ...about(sound.options), kind: sound.options.kind ?? 'main' };
		});
		const offer = {
			video: await Promise.all(video),
			audio: await Promise.all(audio),
			subtitles: subtitles.map(({ options }, i) => {
				return { id: `s${i + 1}`, ...about(options), kind: options.kind ?? 'subtitles' };
			}),
			...(session.live && { live: true, rewind: session.options.rewind }),
			...(session.options.controls && { controls: this.controls(session) })
		};
		if (!this.isFed(session, feed)) return;
		sender.start(offer);
		feed.sharing = true;
		// Not one of the session's timers, which a seek clears.
		const timer = setTimeout(() => {
			for (const picture of feed.pictures) picture.watched ??= true;
			if (this.isFed(session, feed)) this.encodeWatched(session);
		}, WORD_MS);
		timer.unref();
	}

	/** Unless it was taken out in the meantime. */
	private keep(session: Session, feed: Feed, of: { output?: Output }, output: Output): void {
		if (this.isFed(session, feed)) of.output = output;
		else void output.close();
	}

	private tellViewers(session: Session, feed: Feed): void {
		const watching = feed.pictures.some(({ output, watched }) => output && watched);
		if (!this.isFed(session, feed) || watching === feed.watching) return;
		feed.watching = watching;
		this.emit('viewers', { call: feed.call, watching });
	}

	/** Encodes what somebody watches in any of the calls, and nothing else. */
	private encodeWatched(session: Session): void {
		if (session.paused) return this.keepStill(session);
		const { size, playout, versions, options } = session;
		if (this.session !== session || !session.decoded || !size || !playout) return;
		// After a seek, what is there until the first picture is from before.
		if (session.ready !== session.decoded) return;
		const feeds = this.activeFeeds(session);
		versions.forEach((offered, i) => {
			const isWanted = feeds.some(({ pictures }) => pictures[i].watched ?? !!offered.encoder);
			if (!isWanted) {
				offered.encoder?.stop();
				offered.encoder = undefined;
			} else if (!offered.encoder) {
				for (const { pictures } of session.feeds.values()) pictures[i].begun = false;
				offered.encoder = new PictureEncoder(
					size,
					fitted(offered.version, size),
					(data, at) => this.sendPicture(session, i, data, at),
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
		});
		this.keepStill(session);
	}

	private isPaused(session: Session, { call }: Feed): boolean {
		return session.paused || !!this.attached.get(call)?.paused;
	}

	/** Sends paused calls the picture they stand at, until they have a new one. */
	private keepStill(session: Session): void {
		clearTimeout(session.stillTimer);
		const { size, versions, options, playout, stills } = session;
		if (this.session !== session || !size) return;
		const isReady = session.ready === session.decoded;
		const now = session.shown ?? (isReady ? playout?.queued(PICTURE)[0] : undefined);
		const feeds = [...session.feeds.values()];
		for (const feed of feeds) {
			if (!this.isPaused(session, feed)) {
				if (feed.pictures.every((p) => p.begun || !p.watched)) feed.still = undefined;
				continue;
			}
			// Jumping moves those that are paused together, but not a call of its own.
			const isAlone = this.attached.get(feed.call)?.paused;
			if (!now || (feed.still && (isAlone || feed.still.item === now))) continue;
			feed.still = [...stills].find(({ item }) => item === now) ?? new Still(now);
			stills.add(feed.still);
		}
		for (const still of stills) {
			const mine = feeds.filter((feed) => feed.still === still);
			versions.forEach(({ version }, i) => {
				const isWanted = mine.some((feed) => this.needsStill(session, feed, i));
				if (!isWanted) {
					still.encoders[i]?.stop();
					still.encoders[i] = undefined;
				}
				still.encoders[i] ??= !isWanted
					? undefined
					: new PictureEncoder(
							size,
							{ ...fitted(version, size), fps: 1000 / STILL_MS },
							(data, at) => {
								for (const feed of session.feeds.values()) {
									if (feed.still !== still || !this.needsStill(session, feed, i)) continue;
									this.writePicture(feed.pictures[i], data, at);
								}
							},
							// What is already on the screen stays there.
							() => {},
							options.ffmpeg
						);
			});
			if (mine.length) still.repeat();
			else {
				still.stop();
				stills.delete(still);
			}
		}
		if (stills.size) {
			session.stillTimer = setTimeout(() => this.keepStill(session), STILL_MS);
			session.stillTimer.unref();
		}
	}

	private needsStill(session: Session, feed: Feed, version: number): boolean {
		const { output, watched, begun } = feed.pictures[version];
		return !!output && watched !== false && (this.isPaused(session, feed) || !begun);
	}

	/**
	 * To each call where it is watched, beginning with a keyframe. There is one
	 * every two seconds, so calls never ask the encoder for more of them, which
	 * everyone else would pay for.
	 */
	private sendPicture(session: Session, version: number, data: Buffer, at: number): void {
		const { codec } = session.versions[version].version;
		let keyframe: boolean | undefined;
		for (const { pictures } of this.activeFeeds(session)) {
			const picture = pictures[version];
			if (!picture.output || picture.watched === false) continue;
			if (!picture.begun && !(keyframe ??= isKeyframe(data, codec))) continue;
			picture.begun = this.writePicture(picture, data, at);
		}
	}

	private writePicture(picture: FeedPicture, data: Uint8Array, at: number): boolean {
		picture.lastAt = Math.max(at, picture.lastAt + 1);
		return this.write(picture.output!, data, picture.lastAt);
	}

	/** Trouble in one call is no reason to keep it from the others. */
	private write(output: Output, data: Uint8Array, at: number): boolean {
		try {
			output.write(data, at);
			return true;
		} catch {
			return false;
		}
	}

	private stopEncoders({ versions }: Session): void {
		for (const offered of versions) {
			offered.encoder?.stop();
			offered.encoder = undefined;
		}
	}

	private sendSound(session: Session, index: number, { data }: Encoded, at: number): void {
		const outputs = this.activeFeeds(session).flatMap(({ sounds }) => sounds[index].output ?? []);
		if (!outputs.length || performance.now() - at > LATE_MS) return;
		const packet = this.encode(session.sounds[index], data);
		for (const output of outputs) this.write(output, packet, at);
	}

	private encode(sound: Sound, pcm: Buffer): Buffer {
		sound.encoder ??= new OpusEncoder(SOUND_BITRATE);
		if (this.loudness !== 1 || sound.loudness !== 1) pcm = this.scale(sound, pcm);
		return sound.encoder.encode(pcm);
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
		for (const { sender } of this.activeFeeds(session)) {
			sender.showText((id) =>
				textAt(session.subtitles[Number(id.slice(1)) - 1].cues, playout.position)
			);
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

	private drop(session: Session, why?: PlayerError, isReplaced = false): void {
		if (this.session !== session) return;
		this.kill(session);
		for (const timer of session.timers) clearTimeout(timer);
		clearTimeout(this.tickTimer);
		clearTimeout(session.stillTimer);
		for (const still of session.stills) still.stop();
		session.stills.clear();
		this.session = null;
		for (const feed of session.feeds.values()) this.unshare(feed);
		session.feeds.clear();
		for (const sound of session.sounds) sound.encoder?.delete();
		this.set('idle');
		// Too short to ever play is still played.
		if (why) session.started?.reject(why);
		else session.started?.resolve();
		session.started = undefined;
		if (!isReplaced && !this.session) this.emit('sourceChange', null);
	}

	private unshare({ call, sender, pictures, sounds }: Feed): void {
		sender.end();
		const outputs = [...pictures, ...sounds].map(({ output }) => output?.close());
		closings.set(call, Promise.allSettled([closings.get(call), ...outputs]));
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
		if (state === 'idle') return;
		if (this.session) this.sendState(this.session);
		this.emit(state);
	}
}

/** Plays into one call, with a position of its own. A film waits while the call is away. */
export class Player extends Playback {
	protected readonly isForOne = true;

	constructor(private readonly call: Call) {
		super();
		// Done by whoever does the call.
		if (call._isNative && new.target === Player) return call._newPlayer();
	}

	/** Takes the place of whatever the call was showing, a broadcast too. */
	override async play(source: PlaySource, options?: PlayOptions): Promise<void> {
		this.show(this.call, false);
		return super.play(source, options);
	}
}

/**
 * Something playing that any number of calls can show, all at the same point.
 * It belongs to none of them: it can be made and controlled from anywhere, and
 * calls come and go without the others noticing. It goes on when there are
 * none, and then the source is only read and nothing encoded.
 */
export class Broadcast extends Playback {
	protected readonly isForOne = false;

	/** The calls that get this. */
	get calls(): Call[] {
		return [...this.attached.keys()];
	}

	/**
	 * Shows this in a call, from where it is now, instead of whatever the call
	 * was showing. Throws if the bot isn't in the call anymore.
	 */
	attach(call: Call): void {
		this.show(call);
	}

	/** Takes this out of a call, which the bot stays in. Resolves once it is gone. */
	async detach(call: Call): Promise<void> {
		this.release(call, null);
		await closings.get(call);
	}
}
