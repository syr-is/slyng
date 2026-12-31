/** An encrypted Slyng call, as a bot takes part in it. */

import { EventEmitter } from 'node:events';
import {
	CallKeyExchange,
	createCallKeyPair,
	type CallKeyPair,
	type CallMember
} from '@slyng/call-keys';
import { TrackSource } from '@livekit/protocol';
import { OpusRtpPayload, RtpHeader, RtpPacket, Vp8Packetizer, type RTCRtpSender } from 'werift';
import { FrameCrypto, isKeyframe, type Kind } from './frame-crypto';
import {
	claimsOf,
	isFinal,
	LiveKitConnection,
	type OutgoingTrack,
	type RemoteTrack
} from './livekit';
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
}

export interface VideoOptions {
	width: number;
	height: number;
	/** Bits per second, as a hint for the server. */
	bitrate?: number;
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
	onKeyframeNeeded?(): void;
}

/** Waiting times between attempts to get back in, the last one over and over. */
const RETRY_MS = [0, 1000, 2000, 4000, 5000];
/** After this long without getting back in, give up. */
const GIVE_UP_MS = 5 * 60_000;
export class Call extends EventEmitter<CallEvents> {
	/** Frames that arrived but that we had no key for. */
	undecryptable = 0;
	private currentMembers: CallMember[] = [];
	private currentCode: string[] = [];
	private readonly video = new Map<string, { did: string; frames: Vp8Assembler; broken: boolean }>();

	private readonly crypto = new FrameCrypto();
	private readonly outgoing = new Set<Outgoing>();
	private livekit!: LiveKitConnection;
	private keys!: CallKeyExchange;
	private state: 'connected' | 'reconnecting' | 'closed' = 'reconnecting';
	private ownDid = '';

	private constructor(
		readonly channelId: string,
		private readonly pair: CallKeyPair,
		private readonly getAccess: JoinOptions['getAccess']
	) {
		super();
	}

	static async join({ channelId, getAccess }: JoinOptions): Promise<Call> {
		const call = new Call(channelId, await createCallKeyPair(), getAccess);
		await call.connect();
		return call;
	}

	/** With the same key pair each time, so the code to compare stays the same. */
	private async connect(): Promise<void> {
		const { publicKey, pqKeyHash } = this.pair;
		const { url, token } = await this.getAccess(publicKey, pqKeyHash);
		this.ownDid = claimsOf(token).sub;
		const renew = async () => (await this.getAccess(publicKey, pqKeyHash)).token;
		const livekit = await LiveKitConnection.connect(url, token, renew);
		if (this.state === 'closed') {
			livekit.close();
			return;
		}
		this.livekit = livekit;
		const keys = (this.keys = new CallKeyExchange(this.channelId, this.did, this.pair, {
			send: (to, topic, data) => livekit.sendData(to, topic, data),
			setKey: (of, key, own) => (own ? this.crypto.setOwnKey(key) : this.crypto.setKey(of, key)),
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
				for (const [sid, { did }] of this.video) if (did === person.identity) this.video.delete(sid);
			})
			.on('data', (from, topic, payload) => keys.receive(from, topic, payload))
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

	/** Everyone else in the call. */
	get members(): CallMember[] {
		return this.currentMembers;
	}

	/** Empty until someone else is here. */
	get code(): string[] {
		return this.currentCode;
	}

	/** `reason` is only for your own `closed` listeners. */
	leave(reason = 'left'): void {
		this.livekit.close(reason);
		this.end(reason);
	}

	/** Share a picture, the way people share their screen. Takes VP8 frames. */
	publishVideo({ onKeyframeNeeded, ...options }: VideoOptions): Promise<Output> {
		const track = { source: TrackSource.SCREEN_SHARE, name: 'video', ...options };
		const packets = new Vp8Packetizer();
		return this.output({ kind: 'video', track, onKeyframeNeeded }, 90, (data, time) =>
			packets.packetize(data, time)
		);
	}

	/** The sound that goes with it. Takes Opus packets. */
	publishAudio(): Promise<Output> {
		const track = { source: TrackSource.SCREEN_SHARE_AUDIO, name: 'audio' };
		let sequenceNumber = 0;
		return this.output({ kind: 'audio', track }, 48, (data, timestamp) => {
			sequenceNumber = (sequenceNumber + 1) & 0xffff;
			return [new RtpPacket(new RtpHeader({ sequenceNumber, timestamp, payloadType: 96 }), data)];
		});
	}

	private async publish(out: Outgoing): Promise<void> {
		const { livekit } = this;
		const sender = await livekit.publish(out.kind, out.track);
		// Closed or reconnected while the server was thinking about it.
		if (!this.outgoing.has(out)) return livekit.unpublish(sender);
		if (livekit !== this.livekit) return;
		out.sender = sender;
		const { onKeyframeNeeded } = out;
		if (onKeyframeNeeded) sender.onKeyFrameRequest.subscribe(() => onKeyframeNeeded());
	}

	private async output(
		out: Outgoing,
		ticksPerMs: number,
		packetize: (data: Buffer, timestamp: number) => RtpPacket[]
	): Promise<Output> {
		if (this.state === 'closed') throw new Error('Not in the call anymore');
		this.outgoing.add(out);
		// While reconnecting, or if that starts now, it is published on return.
		if (this.isConnected) {
			await this.publish(out).catch((error: Error) => {
				if (this.state === 'closed') throw error;
			});
		}
		return {
			write: (frame, time) => {
				const { sender } = out;
				if (!sender || !frame.length) return;
				const timestamp = Math.round(time * ticksPerMs) >>> 0;
				for (const packet of packetize(this.crypto.encrypt(out.kind, frame), timestamp)) {
					void sender.sendRtp(packet).catch(() => {});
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
		this.undecryptable++;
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
