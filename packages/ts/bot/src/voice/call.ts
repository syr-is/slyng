/** An encrypted Slyng call, as a bot takes part in it. */

import { EventEmitter } from 'node:events';
import { CallKeyExchange, createCallKeyPair, type CallMember } from '@slyng/call-keys';
import { TrackSource } from '@livekit/protocol';
import { OpusRtpPayload, RtpHeader, RtpPacket, Vp8Packetizer, type RTCRtpSender } from 'werift';
import { FrameCrypto, isKeyframe, type Kind } from './frame-crypto';
import { LiveKitConnection, type RemoteTrack } from './livekit';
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
	/** We are out of the call, by our own choice or not. */
	closed: [reason: string];
}

export interface JoinOptions {
	channelId: string;
	/** Swap our public key for a way in, with `POST /api/voice/token`. */
	getAccess(publicKey: string): Promise<{ url: string; token: string }>;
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

const didIn = (token: string): string =>
	JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub;

export class Call extends EventEmitter<CallEvents> {
	/** Frames that arrived but that we had no key for. */
	undecryptable = 0;
	private currentMembers: CallMember[] = [];
	private currentCode: string[] = [];
	private readonly video = new Map<string, { frames: Vp8Assembler; broken: boolean }>();

	private constructor(
		readonly channelId: string,
		/** Who we are in the call. */
		readonly did: string,
		private readonly livekit: LiveKitConnection,
		private readonly crypto: FrameCrypto,
		private readonly keys: CallKeyExchange
	) {
		super();
	}

	static async join({ channelId, getAccess }: JoinOptions): Promise<Call> {
		const pair = await createCallKeyPair();
		const { url, token } = await getAccess(pair.publicKey);
		const did = didIn(token);
		const crypto = new FrameCrypto();
		const livekit = await LiveKitConnection.connect(url, token);
		const keys = new CallKeyExchange(channelId, did, pair, {
			send: (to, topic, data) => livekit.sendData(to, topic, data),
			setKey: (of, key, own) => (own ? crypto.setOwnKey(key) : crypto.setKey(of, key)),
			onMembers: (members) => {
				call.currentMembers = members;
				call.emit('members', members);
			},
			onCode: (code) => {
				call.currentCode = code;
				call.emit('code', code);
			}
		});
		const call = new Call(channelId, did, livekit, crypto, keys);
		livekit
			.on('joined', (person) => keys.joined(person))
			.on('left', (person) => keys.left(person))
			.on('data', (from, topic, payload) => keys.receive(from, topic, payload))
			.on('rtp', (track, packet) => call.receive(track, packet))
			.on('closed', (reason) => {
				keys.stop();
				call.emit('closed', reason);
			});
		await keys.start();
		keys.connected(livekit.participants);
		return call;
	}

	/** Everyone else in the call. */
	get members(): CallMember[] {
		return this.currentMembers;
	}

	/** Empty until someone else is here. */
	get code(): string[] {
		return this.currentCode;
	}

	leave(): void {
		this.livekit.close();
	}

	/** Share a picture, the way people share their screen. Takes VP8 frames. */
	async publishVideo({ onKeyframeNeeded, ...options }: VideoOptions): Promise<Output> {
		const source = TrackSource.SCREEN_SHARE;
		const sender = await this.livekit.publish('video', { source, name: 'video', ...options });
		if (onKeyframeNeeded) sender.onKeyFrameRequest.subscribe(() => onKeyframeNeeded());
		const packets = new Vp8Packetizer();
		return this.output(sender, 'video', 90, (data, time) => packets.packetize(data, time));
	}

	/** The sound that goes with it. Takes Opus packets. */
	async publishAudio(): Promise<Output> {
		const source = TrackSource.SCREEN_SHARE_AUDIO;
		const sender = await this.livekit.publish('audio', { source, name: 'audio' });
		let sequenceNumber = 0;
		return this.output(sender, 'audio', 48, (data, timestamp) => {
			sequenceNumber = (sequenceNumber + 1) & 0xffff;
			return [new RtpPacket(new RtpHeader({ sequenceNumber, timestamp, payloadType: 96 }), data)];
		});
	}

	private output(
		sender: RTCRtpSender,
		kind: Kind,
		ticksPerMs: number,
		packetize: (data: Buffer, timestamp: number) => RtpPacket[]
	): Output {
		let open = true;
		return {
			write: (frame, time) => {
				if (!open || !frame.length) return;
				const timestamp = Math.round(time * ticksPerMs) >>> 0;
				for (const packet of packetize(this.crypto.encrypt(kind, frame), timestamp)) {
					void sender.sendRtp(packet).catch(() => {});
				}
			},
			close: async () => {
				if (!open) return;
				open = false;
				await this.livekit.unpublish(sender);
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
			const { payload } = OpusRtpPayload.deSerialize(packet.payload);
			const data = this.crypto.decrypt(did, 'audio', payload);
			if (data) this.emit('audio', { did, source, data, time: packet.header.timestamp / 48 });
			else this.missed(did);
			return;
		}

		let video = this.video.get(track.sid);
		if (!video) {
			const frames = new Vp8Assembler(() => this.livekit.askForKeyframe(track));
			video = { frames, broken: false };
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
