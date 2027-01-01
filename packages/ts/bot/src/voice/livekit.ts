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
	DisconnectReason,
	Encryption_Type,
	LeaveRequest,
	LeaveRequest_Action,
	ParticipantInfo_State,
	SessionDescription,
	SignalRequest,
	SignalResponse,
	SignalTarget,
	SyncState,
	TrackPublishedResponse,
	TrackSource,
	TrackType,
	TrickleRequest,
	UpdateSubscription,
	UserPacket,
	VideoLayer,
	VideoQuality,
	type JoinResponse,
	type ParticipantInfo,
	type ParticipantPermission,
	type TrackInfo
} from '@livekit/protocol';
import {
	MediaStream,
	MediaStreamTrack,
	RTCPeerConnection,
	useNACK,
	useOPUS,
	useSdesMid,
	useTransportWideCC,
	useH264,
	useVP8,
	useVP9,
	type RTCDataChannel,
	type RTCRtpCodecParameters,
	type RTCRtpReceiver,
	type RTCRtpSender,
	type RtpPacket
} from 'werift';
import { STREAM_TRACK } from '@slyng/call-keys';
import type { Kind, VideoCodec } from './frame-crypto';
import { takeInTurn } from './in-turn';

const PROTOCOL = 15;
const CONNECT_TIMEOUT_MS = 15_000;
const KEYFRAME_EVERY_MS = 1000;
/** How long a connection for media may be silent before we make a new one. */
const LOST_AFTER_MS = 4000;
/** The server keeps our place for about this long. The media goes on meanwhile. */
const RESUME_FOR_MS = 15_000;
const RESUME_EVERY_MS = 1000;
const REASON_WAIT_MS = 500;
/** A token that lasts no longer than this is as good as expired. */
const SPARE_MS = 5000;

const REASONS: Partial<Record<DisconnectReason, string>> = {
	[DisconnectReason.PARTICIPANT_REMOVED]: 'removed from the call',
	[DisconnectReason.DUPLICATE_IDENTITY]: 'joined from somewhere else',
	[DisconnectReason.ROOM_DELETED]: 'the call was ended',
	[DisconnectReason.SERVER_SHUTDOWN]: 'the call server is restarting'
};
/** For the server to hear that we leave, at most. */
const GOODBYE_MS = 2000;
const reasonOf = (reason: DisconnectReason) => REASONS[reason] ?? 'the server ended the call';

const CODECS = { vp8: useVP8, vp9: useVP9, h264: useH264 };
const offeredCodecs = () => Object.values(CODECS).map((use) => use());

export interface OutgoingTrack {
	source: TrackSource;
	name: string;
	/** For pictures. */
	codec?: VideoCodec;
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
	/** The channel for messages works from here on. */
	reachable: [];
	/** Back with the server after a moment without it. The media went on. */
	resumed: [];
	/** What we may send changed. */
	rights: [];
	/** Whether anyone is watching this picture of ours. */
	watched: [sid: string, watched: boolean];
	/** This connection is done for. `final` when joining again won't be allowed. */
	closed: [reason: string, final: boolean];
}

/** One of the two connections, holding back candidates that come too early. */
class Peer {
	private early: string[] | null = [];

	constructor(
		readonly pc: RTCPeerConnection,
		private readonly target: SignalTarget,
		send: (message: SignalRequest['message']) => void,
		onLost: (pc: RTCPeerConnection) => void
	) {
		pc.onIceCandidate.subscribe((candidate) => {
			if (!candidate) return;
			const candidateInit = JSON.stringify(candidate.toJSON());
			send({ case: 'trickle', value: new TrickleRequest({ candidateInit, target }) });
		});
		let timer: ReturnType<typeof setTimeout> | undefined;
		pc.connectionStateChange.subscribe((state) => {
			if (state === 'connected' || state === 'closed') {
				clearTimeout(timer);
				timer = undefined;
			}
			if (state === 'disconnected') timer ??= setTimeout(() => onLost(pc), LOST_AFTER_MS);
			if (state === 'failed') onLost(pc);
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

/** What a token says about its owner, unchecked. */
export function claimsOf(token: string): { sub: string; exp?: number } {
	return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}

/** Errors from asking for a token that trying again won't change. */
const FINAL_CODES = [
	'bad_token',
	'destroyed',
	'forbidden',
	'invalid',
	'not_found',
	'not_ready',
	'no_bot_api'
];

export function isFinal(error: unknown): error is Error {
	return error instanceof Error && FINAL_CODES.includes((error as { code?: string }).code ?? '');
}

/**
 * Other bots' streams come in many versions, and each that we took would be
 * encoded just for us. The first of each is enough to see and hear them.
 */
const isWorthHaving = (name: string) =>
	!name.startsWith(STREAM_TRACK) || /^(v|a)1$/.test(name.slice(STREAM_TRACK.length));

/** We may not send this, because of a role or a moderator. */
export class NotAllowed extends Error {}

/** The server answered, and the answer was no. */
class Refused extends Error {}

/** Connects, and waits for the first answer. With `sid`, gets back to that visit. */
function open(
	base: string,
	token: string,
	sid?: string
): Promise<{ ws: WebSocket; first: SignalResponse; rest: SignalResponse[] }> {
	const query = new URLSearchParams({
		access_token: token,
		auto_subscribe: '0',
		sdk: 'node',
		protocol: String(PROTOCOL),
		...(sid ? { reconnect: '1', sid } : {})
	});
	const ws = new WebSocket(`${base}/rtc?${query}`);
	ws.binaryType = 'arraybuffer';
	return new Promise((resolve, reject) => {
		const rest: SignalResponse[] = [];
		const fail = (reason: string, Kind: new (message: string) => Error = Error) => {
			clearTimeout(timer);
			reject(new Kind(`Could not join the call: ${reason}`));
			ws.close();
		};
		const timer = setTimeout(() => fail('no answer'), CONNECT_TIMEOUT_MS);
		ws.onerror = () => {};
		ws.onclose = () => fail('the server is away or refused the token');
		ws.onmessage = ({ data }) => {
			const response = SignalResponse.fromBinary(new Uint8Array(data as ArrayBuffer));
			const { case: kind } = response.message;
			if (kind === 'leave') return fail('the server refused', Refused);
			if (kind !== 'join' && kind !== 'reconnect') {
				rest.push(response);
				return;
			}
			clearTimeout(timer);
			// Nothing is lost before `follow` takes over: that happens before
			// the next message can be handled.
			resolve({ ws, first: response, rest });
		};
	});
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
	private readonly outgoing = new Map<RTCRtpSender, TrackPublishedResponse>();
	private readonly listening = new WeakSet<MediaStreamTrack>();
	private readonly keyframeAsked = new Map<string, number>();
	/** Pictures of ours that the server says nobody watches. */
	private readonly unwatched = new Set<string>();
	/** The tracks of others that we asked for. */
	private readonly subscribed = new Set<string>();
	private pingTimer?: ReturnType<typeof setInterval>;
	private closed = false;
	private lastHeard = Date.now();
	private resuming = false;
	/** What we wanted to say while the server was away. */
	private readonly unsent: SignalRequest['message'][] = [];
	/** Which visit of ours this is, for getting back to it. */
	private sid = '';
	private rights?: ParticipantPermission;

	private constructor(
		private ws: WebSocket,
		private readonly base: string,
		private token: string,
		private readonly renew: () => Promise<string>
	) {
		super();
	}

	/** `renew` gets another token when this one is too old for coming back. */
	static async connect(
		url: string,
		token: string,
		renew: () => Promise<string>
	): Promise<LiveKitConnection> {
		if (typeof WebSocket === 'undefined') throw new Error('Calls need Node.js 22 or newer');
		const base = url.replace(/^http/, 'ws').replace(/\/$/, '');
		const { ws, first, rest } = await open(base, token);
		const connection = new LiveKitConnection(ws, base, token, renew);
		if (first.message.case !== 'join') {
			ws.close();
			throw new Error('Could not join the call: unexpected answer');
		}
		connection.start(first.message.value);
		connection.follow(ws, rest);
		return connection;
	}

	/** Take what this socket says from now on, after what it said already. */
	private follow(ws: WebSocket, rest: SignalResponse[]): void {
		this.ws = ws;
		this.lastHeard = Date.now();
		for (const response of rest) this.handle(response);
		ws.onmessage = ({ data }) => {
			this.lastHeard = Date.now();
			this.handle(SignalResponse.fromBinary(new Uint8Array(data as ArrayBuffer)));
		};
		ws.onclose = () => void this.resume();
	}

	/**
	 * Losing the server doesn't stop the media, which takes another way, so
	 * try to pick up where we were before starting over.
	 */
	private async resume(): Promise<void> {
		if (this.closed || this.resuming) return;
		this.resuming = true;
		const since = Date.now();
		for (let first = true; Date.now() - since < RESUME_FOR_MS; first = false) {
			if (!first) await new Promise((done) => setTimeout(done, RESUME_EVERY_MS));
			if (this.closed) return;
			const back = await this.freshToken()
				.then((token) => open(this.base, token, this.sid))
				.catch((error: Error) => error);
			if (isFinal(back)) return this.close(back.message);
			if (back instanceof Refused) break;
			if (back instanceof Error) continue;
			if (this.closed || back.first.message.case !== 'reconnect') {
				back.ws.close();
				break;
			}
			this.resuming = false;
			this.ws = back.ws;
			this.send({ case: 'syncState', value: this.state() });
			for (const message of this.unsent.splice(0)) this.send(message);
			this.follow(back.ws, back.rest);
			this.emit('resumed');
			return;
		}
		this.resuming = false;
		this.close('the server went away', false);
	}

	private async freshToken(): Promise<string> {
		const { exp = 0 } = claimsOf(this.token);
		if (exp * 1000 < Date.now() + SPARE_MS) this.token = await this.renew();
		return this.token;
	}

	private state(): SyncState {
		const { publisher, subscriber } = this;
		const describe = (d: { type: string; sdp: string } | null) =>
			d ? new SessionDescription({ type: d.type, sdp: d.sdp }) : undefined;
		const here = [...this.people.values()].flatMap(({ tracks }) => tracks.map(({ sid }) => sid));
		const trackSids = here.filter((sid) => this.subscribed.has(sid));
		return new SyncState({
			answer: describe(subscriber.pc.localDescription),
			offer: describe(publisher.pc.localDescription),
			subscription: new UpdateSubscription({ trackSids, subscribe: true }),
			publishTracks: [...this.outgoing.values()]
		});
	}

	get isClosed(): boolean {
		return this.closed;
	}

	get participants(): ParticipantInfo[] {
		return [...this.people.values()];
	}

	/** Leave, or note that we were made to. */
	close(reason = 'left', final = true): void {
		if (this.closed) return;
		this.closed = true;
		clearInterval(this.pingTimer);
		if (this.ws.readyState === WebSocket.OPEN) {
			this.send({ case: 'leave', value: new LeaveRequest() });
		}
		this.ws.close();
		void this.publisher.pc.close();
		void this.subscriber.pc.close();
		this.emit('closed', reason, final);
	}

	/** Resolves once the server has read that we left. */
	async closeAndWait(reason: string): Promise<void> {
		const { ws } = this;
		const isRead =
			ws.readyState === WebSocket.CLOSED ||
			new Promise((done) => ws.addEventListener('close', done, { once: true }));
		this.close(reason);
		await Promise.race([isRead, new Promise((done) => setTimeout(done, GOODBYE_MS))]);
	}

	/** To one person, or to everyone. */
	async sendData(to: string | null, topic: string, payload: Uint8Array): Promise<void> {
		await this.reliableOpen;
		const destinationIdentities = to === null ? [] : [to];
		const packet = new DataPacket({
			kind: DataPacket_Kind.RELIABLE,
			destinationIdentities,
			sequence: this.sequence++,
			value: {
				case: 'user',
				value: new UserPacket({ payload, topic, destinationIdentities })
			}
		});
		this.reliable.send(Buffer.from(packet.toBinary()));
	}

	/** The server never answers when we ask to send what we may not. */
	maySend(source: TrackSource): boolean {
		if (!this.rights) return true;
		const { canPublish, canPublishSources } = this.rights;
		return canPublish && (!canPublishSources.length || canPublishSources.includes(source));
	}

	/** Throws `NotAllowed` if we may not, or not anymore while we wait. */
	async publish(kind: Kind, options: OutgoingTrack): Promise<RTCRtpSender> {
		if (!this.maySend(options.source)) throw new NotAllowed();
		const transceiver = this.publisher.pc.addTransceiver(new MediaStreamTrack({ kind }), {
			direction: 'sendonly',
			// Without one the offer doesn't say which track is which, and the server guesses.
			streams: [new MediaStream()]
		});
		const { sender } = transceiver;
		const cid = sender.trackId;
		const { codec = 'vp8', width = 0, height = 0, bitrate = 0, source, name } = options;
		if (kind === 'video') {
			// All of them, as the server only looks at the first track's. The first one is used.
			transceiver.setCodecPreferences([CODECS[codec](), ...offeredCodecs()]);
		}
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
		let onRights = () => {};
		const refused = new Promise<null>((resolve) => {
			onRights = () => !this.maySend(source) && resolve(null);
			this.on('rights', onRights);
		});
		const track = await this.orClosed(Promise.race([accepted, refused])).finally(() =>
			this.off('rights', onRights)
		);
		if (!track) {
			this.published.delete(cid);
			this.publisher.pc.removeTrack(sender);
			throw new NotAllowed();
		}
		this.outgoing.set(sender, new TrackPublishedResponse({ cid, track }));
		await this.negotiate();
		return sender;
	}

	/** What the server calls a track of ours. */
	sidOf(sender: RTCRtpSender): string | undefined {
		return this.outgoing.get(sender)?.track?.sid;
	}

	isWatched(sender: RTCRtpSender): boolean {
		return !this.unwatched.has(this.sidOf(sender) ?? '');
	}

	async unpublish(sender: RTCRtpSender): Promise<void> {
		if (this.closed) return;
		this.outgoing.delete(sender);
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

	private start(join: JoinResponse): void {
		this.sid = join.participant?.sid ?? '';
		this.rights = join.participant?.permission;
		for (const person of join.otherParticipants) this.people.set(person.sid, person);

		const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(this.base).hostname);
		const connect = (...video: RTCRtpCodecParameters[]) =>
			new RTCPeerConnection({
				codecs: { audio: [useOPUS({ rtcpFeedback: [useNACK()] })], video },
				headerExtensions: {
					audio: [useSdesMid(), useTransportWideCC()],
					video: [useSdesMid(), useTransportWideCC()]
				},
				iceServers: join.iceServers.flatMap(({ urls, username, credential }) =>
					urls.map((each) => ({ urls: each, username, credential }))
				),
				iceUseDefaultStunServer: false,
				// LiveKit pads to test the connection. Dropped later, those would leave gaps.
				filterProbePaddingOnReceiveRtp: true,
				iceGatheringCompletion: 'standard',
				iceAdditionalHostAddresses: local ? ['127.0.0.1'] : undefined,
				// A keyframe alone can fill the default of 128.
				retransmissionHistory: { maxPackets: 2048, minRetransmitIntervalMs: 20 }
			});
		const send = (message: SignalRequest['message']) => this.send(message);
		for (const person of join.otherParticipants) this.subscribe(person);
		// When the server removes someone, this goes first and the reason follows.
		const lost = (pc: RTCPeerConnection) =>
			setTimeout(() => {
				if (pc.connectionState !== 'connected') this.close('the connection was lost', false);
			}, REASON_WAIT_MS);
		this.publisher = new Peer(connect(...offeredCodecs()), SignalTarget.PUBLISHER, send, lost);
		this.subscriber = new Peer(connect(useVP8()), SignalTarget.SUBSCRIBER, send, lost);

		this.subscriber.pc.onDataChannel.subscribe((channel) => {
			takeInTurn(this.subscriber.pc, channel);
			channel.onMessage.subscribe((data) => this.receiveData(data));
			if (channel.label === '_reliable') this.emit('reachable');
		});

		this.publisher.pc.createDataChannel('_lossy', { ordered: false, maxRetransmits: 0 });
		this.reliable = this.publisher.pc.createDataChannel('_reliable', { ordered: true });
		this.reliableOpen = new Promise((resolve) =>
			this.reliable.stateChanged.subscribe((state) => state === 'open' && resolve())
		);
		this.negotiate().catch(() => this.close('the connection could not be set up', false));

		const { pingInterval = 5, pingTimeout = 15 } = join;
		this.pingTimer = setInterval(() => {
			this.send({ case: 'ping', value: BigInt(Date.now()) });
			// A dead connection can look open for minutes.
			if (this.resuming || Date.now() - this.lastHeard < pingTimeout * 1000) return;
			this.ws.onclose = null;
			this.ws.close();
			void this.resume();
		}, pingInterval * 1000);
	}

	private send(message: SignalRequest['message']): void {
		if (this.ws.readyState === WebSocket.OPEN) {
			this.ws.send(new SignalRequest({ message }).toBinary());
		} else if (message.case !== 'ping') {
			this.unsent.push(message);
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
			case 'subscribedQualityUpdate': {
				const { trackSid, subscribedCodecs } = message.value;
				const watched = subscribedCodecs.some((c) => c.qualities.some((q) => q.enabled));
				this.unwatched[watched ? 'delete' : 'add'](trackSid);
				this.emit('watched', trackSid, watched);
				break;
			}
			case 'refreshToken':
				this.token = message.value;
				break;
			case 'leave': {
				const { action, reason } = message.value;
				if (action === LeaveRequest_Action.RESUME) this.ws.close();
				else this.close(reasonOf(reason), action !== LeaveRequest_Action.RECONNECT);
				break;
			}
		}
	}

	private inOrder(task: () => Promise<void>): void {
		this.receiving = this.receiving.then(task).catch((error: Error) => {
			if (!this.closed) this.close(`the connection could not be set up (${error.message})`, false);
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

	/** Don't wait for the server forever, or longer than we are connected to it. */
	private orClosed<T>(answer: Promise<T>): Promise<T> {
		return new Promise((resolve, reject) => {
			const timer = setTimeout(
				() => this.close('the server stopped answering', false),
				CONNECT_TIMEOUT_MS
			);
			const stop = (reason: string) => {
				clearTimeout(timer);
				reject(new Error(`Call ended: ${reason}`));
			};
			if (this.closed) return stop('left');
			this.once('closed', stop);
			void answer.then((value) => {
				clearTimeout(timer);
				this.off('closed', stop);
				resolve(value);
			});
		});
	}

	private update(person: ParticipantInfo): void {
		if (person.sid === this.sid) {
			this.rights = person.permission ?? this.rights;
			this.emit('rights');
			return;
		}
		const known = this.people.get(person.sid);
		if (person.state === ParticipantInfo_State.DISCONNECTED) {
			if (this.people.delete(person.sid)) this.emit('left', person);
			return;
		}
		// Back before the server noticed that they were gone, which it doesn't say.
		for (const [sid, older] of this.people) {
			if (sid === person.sid || older.identity !== person.identity) continue;
			if (this.people.delete(sid)) this.emit('left', older);
		}
		this.people.set(person.sid, person);
		this.subscribe(person);
		if (!known) this.emit('joined', person);
	}

	private subscribe({ sid, tracks }: ParticipantInfo): void {
		const trackSids = tracks
			.filter(({ sid, name }) => !this.subscribed.has(sid) && isWorthHaving(name))
			.map(({ sid }) => sid);
		if (!trackSids.length) return;
		for (const sid of trackSids) this.subscribed.add(sid);
		const value = new UpdateSubscription({ trackSids, subscribe: true });
		this.send({ case: 'subscription', value });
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
