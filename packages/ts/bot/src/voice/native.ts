/**
 * The same calls, players and broadcasts as in `call.ts` and `player.ts`, done
 * by `@slyng/bot-media` in Rust. Here is only what makes them look the same.
 */

import type { Readable } from 'node:stream';
import { loadNative } from '../native-module';
import type { NativeCall, NativeEvent, NativeHost, NativePlayback } from '../native-module';
import { Call, type CallMember, type JoinOptions, type Output, type VideoOptions } from './call';
import type { PlaySource } from './input';
import { Broadcast, Playback, Player, type PlayerState, type PlayOptions } from './player';
import { PlayerError, type PlayerErrorCode } from './player-error';

/** Something that events from Rust are about. */
interface Target {
	happened(name: string, values: unknown[], data?: Buffer): void;
}

/** After so many events, whatever else Node has to do gets its turn. */
const MAX_AT_ONCE = 200;

/** Errors come with JSON as their text. */
function translated(error: unknown): unknown {
	let why: { code: string | null; message: string };
	try {
		why = JSON.parse((error as Error).message) as typeof why;
	} catch {
		return error;
	}
	if (why.code === 'invalid') return new RangeError(why.message);
	if (why.code) return new PlayerError(why.code as PlayerErrorCode, why.message);
	return new Error(why.message);
}

/** Does this, and tells everyone what came of it before going on. */
function now<T>(work: () => T): T {
	let result: T;
	try {
		result = work();
	} catch (error) {
		throw translated(error);
	} finally {
		events.catchUp();
	}
	return result;
}

async function later<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await now(work);
	} catch (error) {
		throw translated(error);
	} finally {
		events.catchUp();
	}
}

/** Everything that happens in Rust waits in one queue until there is time for it here. */
class Events {
	private started?: NativeHost;
	/** Nobody else may hold on to what isn't doing anything. */
	private readonly targets = new Map<number, WeakRef<Target>>();
	private readonly forgotten = new FinalizationRegistry<number>((key) => this.targets.delete(key));
	private readonly busy = new Set<Target>();
	private timer?: NodeJS.Timeout;
	private soon?: NodeJS.Immediate;

	get host(): NativeHost {
		return (this.started ??= new (loadNative().Host)(() => this.deliver()));
	}

	add(target: Target): number {
		const key = this.host.key();
		this.targets.set(key, new WeakRef(target));
		this.forgotten.register(target, key);
		return key;
	}

	find(key: number | null): Target | undefined {
		return key === null ? undefined : this.targets.get(key)?.deref();
	}

	/** Keeps it, and Node running, for as long as it is busy. */
	keep(target: Target, isBusy: boolean): void {
		if (isBusy) this.busy.add(target);
		else this.busy.delete(target);
		if (this.busy.size) this.timer ??= setInterval(() => {}, 2 ** 30);
		else {
			clearInterval(this.timer);
			this.timer = undefined;
		}
	}

	/** Everything that has happened by now. */
	catchUp(): void {
		this.deliver(this.host.waiting() + 1);
	}

	private deliver(most = MAX_AT_ONCE): void {
		let isThrough = false;
		try {
			for (let count = 0; count < most && !isThrough; count++) isThrough = !this.next();
		} finally {
			// Also after an error, which is a listener's own. The others still get theirs.
			if (!isThrough) this.goOn();
		}
	}

	private goOn(): void {
		this.soon ??= setImmediate(() => {
			this.soon = undefined;
			this.deliver();
		});
	}

	/** False if there is nothing. */
	private next(): boolean {
		const event: NativeEvent | null = this.host.take();
		if (!event) return false;
		const { key, name, values, data } = event;
		this.find(key)?.happened(name, JSON.parse(values) as unknown[], data);
		return true;
	}
}
const events = new Events();

/** Takes something that was made in TypeScript for what it isn't. */
const otherMedia = () =>
	new PlayerError(
		'other_media',
		"This is for calls in TypeScript, and the call isn't. client.createBroadcast() makes the right kind"
	);

/** The call that something else is coming on in right now, and what that is. */
let taking: { call: Call; by: Playback } | null = null;

/** Whoever hears that theirs is over can't take the call back before the next one is in it. */
function take<T>(call: Call, by: Playback, work: () => T): T {
	if (taking && taking.call === call && taking.by !== by) {
		throw new PlayerError('stopped', 'Something else came on');
	}
	const before = taking;
	taking = { call, by };
	try {
		return now(work);
	} finally {
		taking = before;
	}
}

interface Publishing extends Target {
	keep: true;
}

export class CallInRust extends Call {
	override readonly _isNative = true;
	private native!: NativeCall;
	private own?: Player;
	private readonly key: number;
	/** What we send, which events are about too. */
	private readonly sending = new Set<Publishing>();

	private constructor(
		channelId: string,
		private readonly ask: JoinOptions['getAccess']
	) {
		super(channelId, null, ask);
		this.key = events.add(this);
		const listen = (name: string | symbol) => {
			if (name === 'audio' || name === 'video') queueMicrotask(() => this.listen());
		};
		this.on('newListener' as never, listen as never);
		this.on('removeListener' as never, listen as never);
	}

	static override async join({ channelId, getAccess }: JoinOptions): Promise<Call> {
		let refusal: unknown;
		const call = new CallInRust(channelId, async (...keys) => {
			try {
				return await getAccess(...keys);
			} catch (error) {
				refusal = error;
				throw error;
			}
		});
		events.keep(call, true);
		try {
			call.native = await events.host.join(call.key, channelId, false, false);
		} catch (error) {
			events.keep(call, false);
			throw refusal ?? translated(error);
		}
		call.listen();
		return call;
	}

	/** What nobody listens to isn't even sent to us. */
	private listen(): void {
		const isHeard = (name: 'audio' | 'video') => this.listenerCount(name) > 0;
		this.native?.listen(isHeard('audio'), isHeard('video'));
	}

	/** @internal */
	happened(name: string, values: unknown[], data?: Buffer): void {
		if (name === 'access') return void this.letIn(...(values as [number, string, string]));
		if (name === 'audio' || name === 'video') {
			const { keyframe, ...about } = values[0] as { keyframe: boolean };
			values = [{ ...about, data, ...(name === 'video' && { keyframe }) }];
		}
		if (name === 'closed') {
			for (const target of this.sending) events.keep(target, false);
			this.sending.clear();
			events.keep(this, false);
		}
		this.emit(name as never, ...(values as never));
	}

	private async letIn(id: number, publicKey: string, pqKeyHash: string): Promise<void> {
		try {
			const { url, token } = await this.ask(publicKey, pqKeyHash);
			events.host.answer(id, url, token);
		} catch (error) {
			const { code, message } = error as Error & { code?: unknown };
			events.host.refuse(id, typeof code === 'string' ? code : null, String(message));
		}
	}

	override get did(): string {
		return this.native.did;
	}
	override get isConnected(): boolean {
		return this.native.isConnected;
	}
	override get isClosed(): boolean {
		return this.native.isClosed;
	}
	override get members(): CallMember[] {
		return JSON.parse(this.native.members) as CallMember[];
	}
	override get code(): string[] {
		return this.native.code;
	}
	override get undecryptable(): number {
		return this.native.undecryptable;
	}
	/** @internal How the connection is doing. */
	get _stats(): Record<string, number | string | boolean> {
		return JSON.parse(this.native.stats) as Record<string, number | string | boolean>;
	}

	override leave(reason = 'left'): void {
		now(() => this.native.leave(reason));
	}
	/** @internal For tests. */
	_breakOff(all: boolean): void {
		this.native.breakOff(all);
	}
	/** @internal */
	override async _makeWay(): Promise<void> {
		await later(() => this.native.leaveAndWait('joined again'));
	}

	override get player(): Player {
		return (this.own ??= this._newPlayer());
	}
	/** @internal */
	override _newPlayer(): Player {
		return new PlayerInRust(this, this.native);
	}
	/** @internal */
	override get _source(): Playback {
		return (events.find(this.native.showing) as Playback | undefined) ?? this.player;
	}

	override get playerState(): PlayerState {
		return this.native.playerState;
	}
	override get canPause(): boolean {
		return this.native.canPause;
	}
	override get canSeek(): boolean {
		return this.native.canSeek;
	}
	override pause(): void {
		now(() => this.native.pause());
	}
	override resume(): void {
		now(() => this.native.resume());
	}
	override seek(position: number): void {
		now(() => this.native.seek(position));
	}

	override async publishVideo(options: VideoOptions): Promise<Output> {
		const { codec = 'vp8', name = 'video', width, height, bitrate = 0 } = options;
		const { onWatched, onKeyframeNeeded } = options;
		return this.send([codec, name, width, height, bitrate], (event, [watched]) => {
			if (event === 'watched') onWatched?.(watched as boolean);
			else onKeyframeNeeded?.();
		});
	}
	override async publishAudio({ name = 'audio' }: { name?: string } = {}): Promise<Output> {
		return this.send(['opus', name, 0, 0, 0], () => {});
	}

	private async send(
		track: [codec: string, name: string, width: number, height: number, bitrate: number],
		happened: Target['happened']
	): Promise<Output> {
		const target: Publishing = { keep: true, happened };
		const key = events.add(target);
		const keep = (isBusy: boolean) => {
			events.keep(target, isBusy);
			if (isBusy) this.sending.add(target);
			else this.sending.delete(target);
		};
		keep(true);
		try {
			const output = await later(() => this.native.publish(key, ...track));
			return {
				write: (frame, time) => output.write(frame, time),
				close: () => later(() => output.close()).finally(() => keep(false))
			};
		} catch (error) {
			keep(false);
			throw error;
		}
	}

	/** @internal */
	get _native(): NativeCall {
		return this.native;
	}
}

/** What a player and a broadcast have in common, for both to take over. */
abstract class PlaybackInRust extends Playback implements Target {
	protected abstract readonly native: NativePlayback;
	protected abstract readonly putOn: Map<number, PlaySource>;

	happened(name: string, values: unknown[]): void {
		const call = () => events.find(values[0] as number) as unknown as Call;
		const why = (raw: unknown) => {
			const { code, message } = raw as { code: PlayerErrorCode; message: string };
			return new PlayerError(code, message);
		};
		events.keep(this, this.native.source !== null || this.native.calls.length > 0);
		if (name === 'error') values = [why(values[0])];
		else if (name === 'attached') values = [call()];
		else if (name === 'detached') values = [call(), values[1] ? why(values[1]) : null];
		else if (name === 'viewers') values = [{ call: call(), watching: values[1] }];
		else if (name === 'control') {
			const [, did, action, position] = values;
			values = [{ call: call(), did, action, ...(position !== null && { position }) }];
		} else if (name === 'sourceChange') {
			const source = this.putOn.get(values[0] as number) ?? null;
			for (const tag of this.putOn.keys()) {
				if (tag !== this.native.source) this.putOn.delete(tag);
			}
			values = [source];
		}
		this.emit(name as never, ...(values as never));
	}

	override isWatched(call?: Call): boolean {
		return this.native.isWatched(call && nativeOf(call));
	}
	override get state(): PlayerState {
		return this.native.state;
	}
	override get source(): PlaySource | null {
		return this.putOn.get(this.native.source ?? -1) ?? null;
	}
	override get position(): number {
		return this.native.position;
	}
	override get duration(): number | null {
		return this.native.duration;
	}
	override get isLive(): boolean {
		return this.native.isLive;
	}
	override get canSeek(): boolean {
		return this.native.canSeek;
	}
	override get canPause(): boolean {
		return this.native.canPause;
	}
	override get volume(): number {
		return this.native.volume;
	}
	override setVolume(volume: number): void {
		now(() => this.native.setVolume(volume));
	}
	override pause(): void {
		now(() => this.native.pause());
	}
	override resume(): void {
		now(() => this.native.resume());
	}
	override seek(position: number): void {
		now(() => this.native.seek(position));
	}
	override async stop(): Promise<void> {
		await later(() => this.native.stop());
	}

	override async play(source: PlaySource, options: PlayOptions = {}): Promise<void> {
		// JSON has no such numbers, and would leave them out.
		if (options.rewind !== undefined && !(options.rewind >= 0 && options.rewind < Infinity)) {
			throw new RangeError(
				'The minutes to go back can only be a number from 0. Without it, it is up to the viewer'
			);
		}
		const tag = events.host.key();
		this.putOn.set(tag, source);
		const json = JSON.stringify(options);
		if (typeof source === 'string' || source instanceof URL) {
			return this.native.play(tag, json, String(source));
		}
		if ('input' in source) return this.native.play(tag, json, null, source.input);
		const feeder = new (loadNative().Feeder)();
		const started = this.native.play(tag, json, null, null, feeder);
		void feed(source, feeder);
		return started;
	}
}

/** For those below, which aren't made from it but have everything it needs. */
const playInRust = PlaybackInRust.prototype.play as (
	this: Playback,
	source: PlaySource,
	options?: PlayOptions
) => Promise<void>;

async function feed(from: Readable, to: InstanceType<ReturnType<typeof loadNative>['Feeder']>) {
	try {
		for await (const chunk of from) {
			if (!(await to.feed(Buffer.from(chunk as Uint8Array)))) break;
		}
	} catch {
		// It breaks off here, as far as ffmpeg can tell.
	} finally {
		to.end();
	}
}

function nativeOf(call: Call): NativeCall {
	if (!(call instanceof CallInRust)) throw otherMedia();
	return call._native;
}

/** Gives these classes what they share, next to what makes each of them one of its kind. */
function shared(...kinds: { prototype: Playback }[]): void {
	const { constructor: _, ...members } = Object.getOwnPropertyDescriptors(PlaybackInRust.prototype);
	for (const { prototype } of kinds) {
		for (const [name, member] of Object.entries(members)) {
			if (!Object.hasOwn(prototype, name)) Object.defineProperty(prototype, name, member);
		}
	}
}

class PlayerInRust extends Player {
	protected readonly putOn = new Map<number, PlaySource>();
	protected readonly native: NativePlayback;

	constructor(
		private readonly where: CallInRust,
		call: NativeCall
	) {
		super(where);
		this.native = events.host.player(events.add(this as unknown as Target), call);
	}

	override async play(source: PlaySource, options?: PlayOptions): Promise<void> {
		const start = () => playInRust.call(this, source, options);
		await later(() => take(this.where, this, start));
	}
}

export class BroadcastInRust extends Broadcast {
	protected readonly putOn = new Map<number, PlaySource>();
	protected readonly native: NativePlayback;

	constructor() {
		super();
		this.native = events.host.broadcast(events.add(this as unknown as Target));
	}

	override get calls(): Call[] {
		return this.native.calls.map((key) => events.find(key) as unknown as Call);
	}
	override attach(call: Call): void {
		const native = nativeOf(call);
		take(call, this, () => this.native.attach(native));
	}
	override async detach(call: Call): Promise<void> {
		const native = nativeOf(call);
		await later(() => this.native.detach(native));
	}
	override async play(source: PlaySource, options?: PlayOptions): Promise<void> {
		await later(() => playInRust.call(this, source, options));
	}
}
shared(PlayerInRust, BroadcastInRust);
