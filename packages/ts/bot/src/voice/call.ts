/** An encrypted Slyng call, as a bot takes part in it. */

import { EventEmitter } from 'node:events';
import {
	CallKeyExchange,
	createCallKeyPair,
	STREAM_TOPICS,
	StreamBox,
	type CallKeyPair,
	type CallMember
} from '@slyng/call-keys';
import { TrackSource } from '@livekit/protocol';
import {
	H264Packetizer,
	OpusRtpPayload,
	RtpHeader,
	RtpPacket,
	Vp8Packetizer,
	Vp9Packetizer,
	type RTCRtpSender
} from 'werift';
import { FrameCrypto, h264Units, isKeyframe, type Kind, type VideoCodec } from './frame-crypto';
import {
	claimsOf,
	isFinal,
	LiveKitConnection,
	NotAllowed,
	type OutgoingTrack,
	type RemoteTrack
} from './livekit';
import {
	Broadcast,
	Player,
	sourceOf,
	type Playback,
	type PlayerState,
	type PlayOptions
} from './player';
import { PlayerError } from './player-error';
import type { PlaySource } from './input';
import { Vp8Assembler } from './vp8';

export type { CallMember };

const SOURCES = {
	[TrackSource.MICROPHONE]: 'microphone',
	[TrackSource.CAMERA]: 'camera',
	[TrackSource.SCREEN_SHARE]: 'screen',
	[TrackSource.SCREEN_SHARE_AUDIO]: 'screen-audio',
	[TrackSource.UNKNOWN]: 'unknown'
} as const;

export type Source = (typeof SOURCES)[TrackSource];

/** Something someone sent, already decrypted but still encoded. */
export interface MediaFrame {
	did: string;
	source: Source;
	/** One Opus packet, or one VP8 frame. */
	data: Uint8Array;
	/** In milliseconds. Only the difference between two of one track means anything. */
	time: number;
}

export interface VideoFrame extends MediaFrame {
	keyframe: boolean;
}

export interface CallEvents {
	/** Someone came, went, or can now be heard. */
	members: [CallMember[]];
	/** The digits everyone in the call should be seeing. */
	code: [string[]];
	/** Someone's sound. `createAudioDecoder` turns it into samples. */
	audio: [MediaFrame];
	video: [VideoFrame];
	/** The connection broke. Nothing gets through until `reconnected`. */
	reconnecting: [reason: string];
	/** Back in the call, still sending what we were sending. */
	reconnected: [];
	/** We are out of the call for good, by our own choice or not. */
	closed: [reason: string];
}

export interface JoinOptions {
	channelId: string;
	/**
	 * Swap our public key and the hash of our ML-KEM key for a way in, with
	 * `POST /api/voice/token`. Called again whenever the connection has to be
	 * made anew.
	 */
	getAccess(publicKey: string, pqKeyHash: string): Promise<{ url: string; token: string }>;
	/** `native` has `@slyng/bot-media` do it. Fails with `native_unavailable` if that can't be loaded. */
	media?: 'typescript' | 'native';
}

export interface VideoOptions {
	width: number;
	height: number;
	/** Bits per second, as a hint for the server. */
	bitrate?: number;
	/** What the frames are. Default `vp8`. */
	codec?: VideoCodec;
	/** @internal */
	name?: string;
	/** Whether anyone in the call is watching. If not, there is no need to send. */
	onWatched?(watched: boolean): void;
	/** Someone can't show anything until the next keyframe. */
	onKeyframeNeeded?(): void;
}

/** Sends encoded frames. `time` is in milliseconds and has to go up. */
export interface Output {
	write(frame: Uint8Array, time: number): void;
	close(): Promise<void>;
}

/** Something we send, which outlives the connection it goes over. */
interface Outgoing {
	kind: Kind;
	track: OutgoingTrack;
	sender?: RTCRtpSender;
	/** The server is thinking about it. */
	asking?: boolean;
	onKeyframeNeeded?(): void;
	onWatched?(watched: boolean): void;
}

/** H.264 with a length in front of each unit, as its packetizer can take it. */
function withLengths(frame: Buffer): Buffer {
	return Buffer.concat(
		h264Units(frame).flatMap((unit) => {
			const length = Buffer.alloc(4);
			length.writeUInt32BE(unit.length);
			return [length, unit];
		})
	);
}

/** What cuts up encrypted frames. Only the first bytes of those can still be read. */
function packetizerFor(codec: VideoCodec) {
	if (codec === 'vp8') {
		const packets = new Vp8Packetizer();
		return (data: Buffer, time: number) => packets.packetize(data, time);
	}
	if (codec === 'vp9') {
		const packets = new Vp9Packetizer();
		return (data: Buffer, time: number, keyframe: boolean) =>
			packets.packetize(data, time, { isKeyframe: keyframe });
	}
	const packets = new H264Packetizer({ inputFormat: 'length-prefixed', naluLengthSize: 4 });
	return (data: Buffer, time: number) => packets.packetize(withLengths(data), time);
}

/** Waiting times between attempts to get back in, the last one over and over. */
const RETRY_MS = [0, 1000, 2000, 4000, 5000];
/** More packets than this on their way out, and the connection can't keep up. */
const MAX_LEAVING = 1000;
/** The same for messages to viewers, while there is no way out for them. */
const MAX_TELLING = 500;
/** After this long without getting back in, give up. */
const GIVE_UP_MS = 5 * 60_000;
export class Call extends EventEmitter<CallEvents> {
	private missedFrames = 0;
	private currentMembers: CallMember[] = [];
	private currentCode: string[] = [];
	private readonly video = new Map<
		string,
		{ did: string; frames: Vp8Assembler; broken: boolean }
	>();

	private readonly crypto = new FrameCrypto();
	private box!: StreamBox;
	private telling: Promise<unknown> = Promise.resolve();
	private untold = 0;
	private ownPlayer?: Player;
	/** @internal What viewers say about a stream of ours, and when they are gone. */
	readonly viewers = new EventEmitter<{
		message: [from: string, topic: string, message: unknown];
		left: [did: string];
	}>();
	private readonly outgoing = new Set<Outgoing>();
	private livekit!: LiveKitConnection;
	private keys!: CallKeyExchange;
	private state: 'connected' | 'reconnecting' | 'closed' = 'reconnecting';
	private ownDid = '';

	/** @internal Whether `@slyng/bot-media` does the work. Only its broadcasts fit in then. */
	readonly _isNative: boolean = false;

	protected constructor(
		readonly channelId: string,
		private readonly pair: CallKeyPair | null,
		private readonly getAccess: JoinOptions['getAccess']
	) {
		super();
	}

	static async join({ channelId, getAccess, media }: JoinOptions): Promise<Call> {
		if (media === 'native') {
			const { CallInRust } = await import('./native');
			return CallInRust.join({ channelId, getAccess });
		}
		const call = new Call(channelId, await createCallKeyPair(), getAccess);
		await call.connect();
		return call;
	}

	/** With the same key pair each time, so the code to compare stays the same. */
	private async connect(): Promise<void> {
		const pair = this.pair!;
		const { publicKey, pqKeyHash } = pair;
		const { url, token } = await this.getAccess(publicKey, pqKeyHash);
		this.ownDid = claimsOf(token).sub;
		const renew = async () => (await this.getAccess(publicKey, pqKeyHash)).token;
		const livekit = await LiveKitConnection.connect(url, token, renew);
		if (this.state === 'closed') {
			livekit.close();
			return;
		}
		this.livekit = livekit;
		const box = (this.box = new StreamBox(this.channelId, this.did));
		const keys = (this.keys = new CallKeyExchange(this.channelId, this.did, pair, {
			send: (to, topic, data) => livekit.sendData(to, topic, data),
			setKey: (of, key, own) => {
				box.setKey(of, key);
				if (own) this.crypto.setOwnKey(key);
				else this.crypto.setKey(of, key);
			},
			onMembers: (members) => {
				this.currentMembers = members;
				this.emit('members', members);
			},
			onCode: (code) => {
				this.currentCode = code;
				this.emit('code', code);
			}
		}));
		livekit
			.on('joined', (person) => keys.joined(person))
			.on('left', (person) => {
				keys.left(person);
				this.viewers.emit('left', person.identity);
				for (const [sid, { did }] of this.video)
					if (did === person.identity) this.video.delete(sid);
			})
			.on('data', (from, topic, payload) => {
				keys.receive(from, topic, payload);
				void this.hear(from, topic, payload);
			})
			.on('watched', (sid, watched) => {
				for (const { sender, onWatched } of this.outgoing) {
					if (sender && livekit.sidOf(sender) === sid) onWatched?.(watched);
				}
			})
			.on('rights', () => this.followRights(livekit))
			// What was sent to us before this is gone.
			.on('reachable', () => keys.reconnected())
			.on('resumed', () => keys.reconnected())
			.on('rtp', (track, packet) => this.receive(track, packet))
			.on('closed', (reason, final) => {
				keys.stop();
				this.video.clear();
				for (const out of this.outgoing) out.sender = undefined;
				if (final) this.end(reason);
				// Broken before it was up: whoever is in `connect` deals with it.
				else if (this.state === 'connected') void this.reconnect(reason);
			});
		await keys.start();
		keys.connected(livekit.participants);
		// Again for whatever was added in the meantime.
		const tried = new Set<Outgoing>();
		for (let left = [...this.outgoing]; left.length; ) {
			for (const out of left) tried.add(out);
			await Promise.all(left.map((out) => this.publish(out)));
			left = [...this.outgoing].filter((out) => !tried.has(out));
		}
		if (livekit.isClosed) throw new Error('The connection was lost again');
		this.state = 'connected';
	}

	private async reconnect(reason: string): Promise<void> {
		this.state = 'reconnecting';
		this.emit('reconnecting', reason);
		const since = Date.now();
		for (let attempt = 0; this.state === 'reconnecting'; attempt++) {
			const wait = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)];
			// Not all at once, when the server was away for everyone.
			await new Promise((done) => setTimeout(done, wait * (0.75 + Math.random() / 2)));
			if (this.state !== 'reconnecting') return;
			try {
				await this.connect();
			} catch (error) {
				if (isFinal(error) || Date.now() - since > GIVE_UP_MS) {
					this.livekit.close();
					this.end(`${reason}, and there was no way back: ${(error as Error).message}`);
				}
			}
		}
		if (this.isConnected) this.emit('reconnected');
	}

	private end(reason: string): void {
		if (this.state === 'closed') return;
		this.state = 'closed';
		this.currentMembers = [];
		this.currentCode = [];
		this.emit('closed', reason);
	}

	/** Who we are in the call. */
	get did(): string {
		return this.ownDid;
	}

	/** False while getting back in after losing the connection, and at the end. */
	get isConnected(): boolean {
		return this.state === 'connected';
	}

	/** We are out of it for good. */
	get isClosed(): boolean {
		return this.state === 'closed';
	}

	/** Everyone else in the call. */
	get members(): CallMember[] {
		return this.currentMembers;
	}

	/** Empty until someone else is here. */
	get code(): string[] {
		return this.currentCode;
	}

	/** Frames that arrived but that we had no key for. */
	get undecryptable(): number {
		return this.missedFrames;
	}

	/** `reason` is only for your own `closed` listeners. */
	leave(reason = 'left'): void {
		this.livekit.close(reason);
		this.end(reason);
	}

	/**
	 * @internal Before we join here again. The server knows us by our name, so
	 * it could take a goodbye after that for one from the new visit.
	 */
	async _makeWay(): Promise<void> {
		const reason = 'joined again';
		const isRead = this.livekit.closeAndWait(reason);
		this.end(reason);
		await isRead;
	}

	// ── What is on here ───────────────────────────────────────────────────────
	// These act on this call alone, also while it shows a broadcast.

	/** The player of this call. It has a position of its own, whatever else plays elsewhere. */
	get player(): Player {
		return (this.ownPlayer ??= new Player(this));
	}

	/** The broadcast this call shows, if it shows one. */
	get broadcast(): Broadcast | null {
		const source = this._source;
		return source instanceof Broadcast ? source : null;
	}

	/** @internal The right kind for this call. */
	_newPlayer(): Player {
		return new Player(this);
	}

	/** @internal */
	get _source(): Playback {
		return sourceOf(this) ?? this.player;
	}

	/** Plays this here, and nowhere else. The same as `call.player.play()`. */
	play(source: PlaySource, options?: PlayOptions): Promise<void> {
		return this.player.play(source, options);
	}

	/** What is on here: `paused` also if only this call is. */
	get playerState(): PlayerState {
		const { _source: source } = this;
		return source.state !== 'idle' && source._isPausedIn(this) ? 'paused' : source.state;
	}
	/** In milliseconds. */
	get position(): number {
		return this._source.position;
	}
	get isLive(): boolean {
		return this._source.isLive;
	}
	get canPause(): boolean {
		return !!this.broadcast || this._source.canPause;
	}
	/** Not in a broadcast: everyone it goes to is at the same point. */
	get canSeek(): boolean {
		return !this.broadcast && this._source.canSeek;
	}

	/** A broadcast goes on without this call. */
	pause(): void {
		const { broadcast } = this;
		if (broadcast) broadcast._pauseIn(this, true);
		else this._source.pause();
	}

	/** Back to where the broadcast is by now. Anything else goes on as `player.resume()` says. */
	resume(): void {
		const { broadcast } = this;
		if (broadcast) broadcast._pauseIn(this, false);
		else this._source.resume();
	}

	/** To a position in milliseconds. Throws `shared` while this call shows a broadcast. */
	seek(position: number): void {
		if (this.broadcast) {
			throw new PlayerError(
				'shared',
				"One call of a broadcast can't be somewhere else. Seek the broadcast, for all its calls, or give this one its own player with call.play(source, { start })"
			);
		}
		this._source.seek(position);
	}

	/** Nothing is on here anymore. A broadcast goes on elsewhere, and the bot stays in the call. */
	async stop(): Promise<void> {
		const { broadcast } = this;
		if (broadcast) await broadcast.detach(this);
		else await this._source.stop();
	}

	/** @internal Something about a stream of ours, to one viewer or all of them. In order. */
	tell(to: string | null, topic: string, message: object): void {
		const { box, livekit } = this;
		if (this.untold >= MAX_TELLING) return;
		this.untold++;
		this.telling = this.telling
			.then(async () => livekit.sendData(to, topic, await box.seal(topic, message)))
			// Whoever misses the manifest asks for it.
			.catch(() => {})
			.finally(() => this.untold--);
	}

	private async hear(from: string, topic: string | undefined, payload: Uint8Array): Promise<void> {
		if (topic === STREAM_TOPICS.ask) this.viewers.emit('message', from, topic, null);
		if (topic !== STREAM_TOPICS.want && topic !== STREAM_TOPICS.control) return;
		const message = await this.box.open(from, topic, payload);
		if (message) this.viewers.emit('message', from, topic, message);
	}

	/** Share a picture, the way people share their screen. Takes encoded frames. */
	publishVideo({ onKeyframeNeeded, onWatched, ...options }: VideoOptions): Promise<Output> {
		const { codec = 'vp8', name = 'video' } = options;
		const track = { source: TrackSource.SCREEN_SHARE, ...options, name };
		const out = { kind: 'video' as const, track, onKeyframeNeeded, onWatched };
		return this.output(out, 90, packetizerFor(codec));
	}

	/** The sound that goes with it. Takes Opus packets. */
	publishAudio({ name = 'audio' }: { /** @internal */ name?: string } = {}): Promise<Output> {
		const track = { source: TrackSource.SCREEN_SHARE_AUDIO, name };
		let sequenceNumber = 0;
		return this.output({ kind: 'audio', track }, 48, (data, timestamp) => {
			sequenceNumber = (sequenceNumber + 1) & 0xffff;
			return [new RtpPacket(new RtpHeader({ sequenceNumber, timestamp, payloadType: 96 }), data)];
		});
	}

	/** Stop what we may not send anymore, and go on with what we may send again. */
	private followRights(livekit: LiveKitConnection): void {
		if (livekit !== this.livekit || !this.isConnected) return;
		for (const out of this.outgoing) {
			const { sender } = out;
			if (livekit.maySend(out.track.source)) {
				if (!sender) void this.publish(out).catch(() => {});
			} else if (sender) {
				out.sender = undefined;
				out.onWatched?.(false);
				void livekit.unpublish(sender).catch(() => {});
			}
		}
	}

	private async publish(out: Outgoing): Promise<void> {
		const { livekit } = this;
		if (out.asking) return;
		out.asking = true;
		const sender = await livekit
			.publish(out.kind, out.track)
			.catch((error: unknown) => {
				// Nobody hears or sees it for now, and it goes on once we may again.
				if (error instanceof NotAllowed) return null;
				throw error;
			})
			.finally(() => (out.asking = false));
		if (!sender) return out.onWatched?.(false);
		// Closed or reconnected while the server was thinking about it.
		if (!this.outgoing.has(out)) return livekit.unpublish(sender);
		if (livekit !== this.livekit) return;
		out.sender = sender;
		out.onWatched?.(livekit.isWatched(sender));
		const { onKeyframeNeeded } = out;
		if (onKeyframeNeeded) sender.onKeyFrameRequest.subscribe(() => onKeyframeNeeded());
	}

	private async output(
		out: Outgoing,
		ticksPerMs: number,
		packetize: (data: Buffer, timestamp: number, keyframe: boolean) => RtpPacket[]
	): Promise<Output> {
		if (this.state === 'closed') throw new Error('Not in the call anymore');
		this.outgoing.add(out);
		// While reconnecting, or if that starts now, it is published on return.
		if (this.isConnected) {
			await this.publish(out).catch((error: Error) => {
				if (this.state === 'closed') throw error;
			});
		}
		let leaving = 0;
		let broken = false;
		const left = () => void leaving--;
		return {
			write: (frame, time) => {
				const { sender } = out;
				if (!sender || !frame.length) return;
				// Leave some out rather than pile them up. What follows needs a keyframe.
				if (leaving > MAX_LEAVING) {
					broken = out.kind === 'video';
					return;
				}
				const timestamp = Math.round(time * ticksPerMs) >>> 0;
				const { codec } = out.track;
				const keyframe = out.kind === 'video' && isKeyframe(frame, codec);
				if (broken && !keyframe) return;
				broken = false;
				const sealed = this.crypto.encrypt(out.kind, frame, codec);
				for (const packet of packetize(sealed, timestamp, keyframe)) {
					leaving++;
					void sender.sendRtp(packet).then(left, left);
				}
			},
			close: async () => {
				const { sender } = out;
				out.sender = undefined;
				if (this.outgoing.delete(out) && sender) {
					// If it fails, the connection is gone and the track with it.
					await this.livekit.unpublish(sender).catch(() => {});
				}
			}
		};
	}

	private missed(did: string): void {
		this.missedFrames++;
		this.keys.missed(did);
	}

	private receive(track: RemoteTrack, packet: RtpPacket): void {
		const { did } = track;
		const source = SOURCES[track.source];
		if (track.kind === 'audio') {
			// Called a picture to get past a moderator's mute.
			if (track.source === TrackSource.CAMERA || track.source === TrackSource.SCREEN_SHARE) return;
			const { payload } = OpusRtpPayload.deSerialize(packet.payload);
			const data = this.crypto.decrypt(did, 'audio', payload);
			if (data) this.emit('audio', { did, source, data, time: packet.header.timestamp / 48 });
			else this.missed(did);
			return;
		}

		let video = this.video.get(track.sid);
		if (!video) {
			const frames = new Vp8Assembler(() => this.livekit.askForKeyframe(track));
			video = { did, frames, broken: false };
			this.video.set(track.sid, video);
		}
		for (const { data: sealed, timestamp } of video.frames.push(packet)) {
			const data = this.crypto.decrypt(did, 'video', sealed);
			if (!data) {
				video.broken = true;
				this.missed(did);
				continue;
			}
			// Every frame builds on the one before, back to a keyframe.
			const keyframe = isKeyframe(data);
			if (video.broken && !keyframe) {
				this.livekit.askForKeyframe(track);
				continue;
			}
			video.broken = false;
			this.emit('video', { did, source, data, keyframe, time: timestamp / 90 });
		}
	}
}
