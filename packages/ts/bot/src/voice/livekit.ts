/**
 * The part of a LiveKit client a bot needs, on a WebRTC library that hands
 * over the encoded frames. LiveKit's own Node library encrypts them itself,
 * and not the way the apps do (see frame-crypto.ts).
 *
 * There are two connections: one we send on, where we make the offers, and
 * one we receive on, where the server does.
 */

import { EventEmitter } from 'node:events';
import {
	AddTrackRequest,
	DataPacket,
	DataPacket_Kind,
	Encryption_Type,
	LeaveRequest,
	ParticipantInfo_State,
	SessionDescription,
	SignalRequest,
	SignalResponse,
	SignalTarget,
	TrackSource,
	TrackType,
	TrickleRequest,
	UserPacket,
	VideoLayer,
	VideoQuality,
	type JoinResponse,
	type ParticipantInfo,
	type TrackInfo
} from '@livekit/protocol';
import {
	MediaStreamTrack,
	RTCPeerConnection,
	useOPUS,
	useSdesMid,
	useTransportWideCC,
	useVP8,
	type RTCDataChannel,
	type RTCRtpReceiver,
	type RTCRtpSender,
	type RtpPacket
} from 'werift';
import type { Kind } from './frame-crypto';

const PROTOCOL = 15;
const CONNECT_TIMEOUT_MS = 15_000;
const KEYFRAME_EVERY_MS = 1000;

export interface OutgoingTrack {
	source: TrackSource;
	name: string;
	width?: number;
	height?: number;
	bitrate?: number;
}

export interface RemoteTrack {
	did: string;
	kind: Kind;
	source: TrackSource;
	sid: string;
}

interface Events {
	joined: [ParticipantInfo];
	left: [ParticipantInfo];
	data: [from: string, topic: string | undefined, payload: Uint8Array];
	rtp: [RemoteTrack, RtpPacket];
	/** Not coming back: join again with a new token. */
	closed: [reason: string];
}

/** One of the two connections, holding back candidates that come too early. */
class Peer {
	private early: string[] | null = [];

	constructor(
		readonly pc: RTCPeerConnection,
		private readonly target: SignalTarget,
		send: (message: SignalRequest['message']) => void,
		onFailed: () => void
	) {
		pc.onIceCandidate.subscribe((candidate) => {
			if (!candidate) return;
			const candidateInit = JSON.stringify(candidate.toJSON());
			send({ case: 'trickle', value: new TrickleRequest({ candidateInit, target }) });
		});
		pc.connectionStateChange.subscribe((state) => {
			if (state === 'failed') onFailed();
		});
	}

	async setRemote(type: 'offer' | 'answer', sdp: string): Promise<void> {
		await this.pc.setRemoteDescription({ type, sdp });
		const early = this.early ?? [];
		this.early = null;
		for (const candidate of early) await this.add(candidate);
	}

	async add(candidate: string): Promise<void> {
		if (this.early) this.early.push(candidate);
		else await this.pc.addIceCandidate(JSON.parse(candidate));
	}

	is(target: SignalTarget): boolean {
		return this.target === target;
	}
}

export class LiveKitConnection extends EventEmitter<Events> {
	/** Everyone else here, by the `sid` of this visit. */
	private readonly people = new Map<string, ParticipantInfo>();
	private publisher!: Peer;
	private subscriber!: Peer;
	private reliable!: RTCDataChannel;
	private reliableOpen!: Promise<void>;
	private sequence = 1;
	private negotiating: Promise<void> = Promise.resolve();
	private receiving: Promise<void> = Promise.resolve();
	private answered?: (sdp: string) => void;
	private readonly published = new Map<string, (track: TrackInfo) => void>();
	private readonly listening = new WeakSet<MediaStreamTrack>();
	private readonly keyframeAsked = new Map<string, number>();
	private pingTimer?: ReturnType<typeof setInterval>;
	private closed = false;

	private constructor(private readonly ws: WebSocket) {
		super();
	}

	static async connect(url: string, token: string): Promise<LiveKitConnection> {
		const query = new URLSearchParams({
			access_token: token,
			auto_subscribe: '1',
			sdk: 'node',
			protocol: String(PROTOCOL)
		});
		const base = url.replace(/^http/, 'ws').replace(/\/$/, '');
		const ws = new WebSocket(`${base}/rtc?${query}`);
		ws.binaryType = 'arraybuffer';
		const connection = new LiveKitConnection(ws);
		const early: SignalResponse[] = [];
		const join = await new Promise<JoinResponse>((resolve, reject) => {
			const fail = (reason: string) => {
				reject(new Error(`Could not join the call: ${reason}`));
				ws.close();
			};
			const timer = setTimeout(() => fail('no answer'), CONNECT_TIMEOUT_MS);
			ws.onclose = () => fail('the server refused the token');
			ws.onmessage = ({ data }) => {
				const response = SignalResponse.fromBinary(new Uint8Array(data as ArrayBuffer));
				if (response.message.case !== 'join') {
					early.push(response);
					return;
				}
				clearTimeout(timer);
				resolve(response.message.value);
				ws.onmessage = (event) =>
					connection.handle(SignalResponse.fromBinary(new Uint8Array(event.data as ArrayBuffer)));
				ws.onclose = () => connection.close('the server went away');
			};
		});
		connection.start(join, url);
		for (const response of early) connection.handle(response);
		return connection;
	}

	get participants(): ParticipantInfo[] {
		return [...this.people.values()];
	}

	/** Leave, or note that we were made to. */
	close(reason = 'left'): void {
		if (this.closed) return;
		this.closed = true;
		clearInterval(this.pingTimer);
		if (this.ws.readyState === WebSocket.OPEN) {
			this.send({ case: 'leave', value: new LeaveRequest() });
			this.ws.close();
		}
		void this.publisher.pc.close();
		void this.subscriber.pc.close();
		this.emit('closed', reason);
	}

	async sendData(to: string, topic: string, payload: Uint8Array): Promise<void> {
		await this.reliableOpen;
		const packet = new DataPacket({
			kind: DataPacket_Kind.RELIABLE,
			destinationIdentities: [to],
			sequence: this.sequence++,
			value: {
				case: 'user',
				value: new UserPacket({ payload, topic, destinationIdentities: [to] })
			}
		});
		this.reliable.send(Buffer.from(packet.toBinary()));
	}

	async publish(kind: Kind, options: OutgoingTrack): Promise<RTCRtpSender> {
		const { sender } = this.publisher.pc.addTransceiver(new MediaStreamTrack({ kind }), {
			direction: 'sendonly'
		});
		const cid = sender.trackId;
		const { width = 0, height = 0, bitrate = 0, source, name } = options;
		const accepted = new Promise<TrackInfo>((resolve) => this.published.set(cid, resolve));
		this.send({
			case: 'addTrack',
			value: new AddTrackRequest({
				cid,
				name,
				source,
				type: kind === 'audio' ? TrackType.AUDIO : TrackType.VIDEO,
				encryption: Encryption_Type.GCM,
				...(kind === 'audio'
					? { stereo: true, disableDtx: true, disableRed: true }
					: {
							width,
							height,
							layers: [new VideoLayer({ quality: VideoQuality.HIGH, width, height, bitrate })]
						})
			})
		});
		await this.orClosed(accepted);
		await this.negotiate();
		return sender;
	}

	async unpublish(sender: RTCRtpSender): Promise<void> {
		if (this.closed) return;
		this.publisher.pc.removeTrack(sender);
		await this.negotiate();
	}

	/** Not more than once a second for each track. */
	askForKeyframe({ sid }: RemoteTrack): void {
		const now = Date.now();
		if (now - (this.keyframeAsked.get(sid) ?? 0) < KEYFRAME_EVERY_MS) return;
		const receiver = this.subscriber.pc.getReceivers().find((r) => r.remoteTrackId === sid);
		if (!receiver?.track.ssrc) return;
		this.keyframeAsked.set(sid, now);
		void receiver.sendRtcpPLI(receiver.track.ssrc);
	}

	private start(join: JoinResponse, url: string): void {
		for (const person of join.otherParticipants) this.people.set(person.sid, person);

		const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
		const connect = () =>
			new RTCPeerConnection({
				codecs: { audio: [useOPUS()], video: [useVP8()] },
				headerExtensions: {
					audio: [useSdesMid(), useTransportWideCC()],
					video: [useSdesMid(), useTransportWideCC()]
				},
				iceServers: join.iceServers.flatMap(({ urls, username, credential }) =>
					urls.map((each) => ({ urls: each, username, credential }))
				),
				iceUseDefaultStunServer: false,
				iceGatheringCompletion: 'standard',
				iceAdditionalHostAddresses: local ? ['127.0.0.1'] : undefined,
				// A keyframe alone can fill the default of 128.
				retransmissionHistory: { maxPackets: 1024 }
			});
		const send = (message: SignalRequest['message']) => this.send(message);
		const failed = () => this.close('the connection was lost');
		this.publisher = new Peer(connect(), SignalTarget.PUBLISHER, send, failed);
		this.subscriber = new Peer(connect(), SignalTarget.SUBSCRIBER, send, failed);

		this.subscriber.pc.onDataChannel.subscribe((channel) =>
			channel.onMessage.subscribe((data) => this.receiveData(data))
		);

		this.publisher.pc.createDataChannel('_lossy', { ordered: false, maxRetransmits: 0 });
		this.reliable = this.publisher.pc.createDataChannel('_reliable', { ordered: true });
		this.reliableOpen = new Promise((resolve) =>
			this.reliable.stateChanged.subscribe((state) => state === 'open' && resolve())
		);
		this.negotiate().catch(() => this.close('the connection could not be set up'));

		this.pingTimer = setInterval(
			() => this.send({ case: 'ping', value: BigInt(Date.now()) }),
			(join.pingInterval || 10) * 1000
		);
	}

	private send(message: SignalRequest['message']): void {
		if (this.ws.readyState === WebSocket.OPEN) {
			this.ws.send(new SignalRequest({ message }).toBinary());
		}
	}

	private handle({ message }: SignalResponse): void {
		switch (message.case) {
			case 'offer':
				this.inOrder(() => this.answer(message.value.sdp));
				break;
			case 'answer':
				this.answered?.(message.value.sdp);
				break;
			case 'trickle': {
				const { candidateInit, target } = message.value;
				const peer = this.publisher.is(target) ? this.publisher : this.subscriber;
				this.inOrder(() => peer.add(candidateInit));
				break;
			}
			case 'trackPublished':
				if (message.value.track) this.published.get(message.value.cid)?.(message.value.track);
				this.published.delete(message.value.cid);
				break;
			case 'update':
				for (const person of message.value.participants) this.update(person);
				break;
			case 'leave':
				this.close('the server ended the call');
				break;
		}
	}

	private inOrder(task: () => Promise<void>): void {
		this.receiving = this.receiving.then(task).catch((error: Error) => {
			if (!this.closed) this.close(`the connection could not be set up (${error.message})`);
		});
	}

	private async answer(sdp: string): Promise<void> {
		const { pc } = this.subscriber;
		await this.subscriber.setRemote('offer', sdp);
		for (const { receiver } of pc.getTransceivers()) this.listen(receiver);
		await pc.setLocalDescription(await pc.createAnswer());
		const answer = new SessionDescription({ type: 'answer', sdp: pc.localDescription!.sdp });
		this.send({ case: 'answer', value: answer });
	}

	/** One offer at a time: each waits for the answer to the last. */
	private negotiate(): Promise<void> {
		const next = this.negotiating.then(async () => {
			if (this.closed) return;
			const { pc } = this.publisher;
			await pc.setLocalDescription(await pc.createOffer());
			const answer = new Promise<string>((resolve) => (this.answered = resolve));
			const offer = new SessionDescription({ type: 'offer', sdp: pc.localDescription!.sdp });
			this.send({ case: 'offer', value: offer });
			await this.publisher.setRemote('answer', await this.orClosed(answer));
		});
		this.negotiating = next.catch(() => {});
		return next;
	}

	/** Don't wait for the server any longer than we are connected to it. */
	private orClosed<T>(answer: Promise<T>): Promise<T> {
		return new Promise((resolve, reject) => {
			const stop = (reason: string) => reject(new Error(`Call ended: ${reason}`));
			if (this.closed) return stop('left');
			this.once('closed', stop);
			void answer.then((value) => {
				this.off('closed', stop);
				resolve(value);
			});
		});
	}

	private update(person: ParticipantInfo): void {
		const known = this.people.has(person.sid);
		if (person.state === ParticipantInfo_State.DISCONNECTED) {
			if (this.people.delete(person.sid)) this.emit('left', person);
			return;
		}
		this.people.set(person.sid, person);
		if (!known) this.emit('joined', person);
	}

	private receiveData(data: string | Buffer): void {
		if (typeof data === 'string') return;
		const packet = DataPacket.fromBinary(data);
		if (packet.value.case !== 'user') return;
		const { payload, topic, participantIdentity } = packet.value.value;
		this.emit('data', packet.participantIdentity || participantIdentity, topic, payload);
	}

	/** The server reuses receivers for other tracks, so look up whose it is each time. */
	private listen(receiver: RTCRtpReceiver): void {
		const { kind } = receiver;
		if (kind !== 'audio' && kind !== 'video') return;
		for (const track of receiver.tracks) {
			if (this.listening.has(track)) continue;
			this.listening.add(track);
			track.onReceiveRtp.subscribe((packet, _extensions, info) => {
				if (info?.type === 'padding' || !packet.payload.length) return;
				const remote = this.trackBySid(receiver.remoteTrackId, kind);
				if (remote) this.emit('rtp', remote, packet);
			});
		}
	}

	private trackBySid(sid: string | undefined, kind: Kind): RemoteTrack | null {
		for (const { identity, tracks } of this.people.values()) {
			const found = tracks.find((t) => t.sid === sid);
			if (found) return { did: identity, kind, source: found.source, sid: found.sid };
		}
		return null;
	}
}
