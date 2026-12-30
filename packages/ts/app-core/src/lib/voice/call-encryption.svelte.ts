/**
 * End-to-end encryption for calls. LiveKit encrypts the audio and video; this
 * decides on the keys and gets them to the other people in the call.
 *
 * The server passes on everyone's public key and the sealed messages, and can
 * open none of them. It could still hand out a key of its own in place of
 * someone's, which is what comparing `code` rules out.
 */

import {
	BaseKeyProvider,
	RoomEvent,
	isE2EESupported,
	type Participant,
	type RemoteParticipant,
	type Room
} from 'livekit-client';
import {
	callCode,
	createCallKeyPair,
	createMediaKey,
	deriveSharedKey,
	openMediaKey,
	sealMediaKey,
	type CallKeyPair,
	type MediaKey
} from './call-keys';

const KEY_TOPIC = 'slyng.call-key';
const ASK_TOPIC = 'slyng.call-key.ask';
/** How many of a person's keys LiveKit remembers, for frames still arriving. */
const KEYRING = 16;
/** Time for a new key to arrive before we start using it. */
const HEAD_START_MS = 400;
const ASK_EVERY_MS = 1000;

export interface CallMember {
	did: string;
	/** Missing when their app didn't send a key, so they can't hear anyone. */
	hasKey: boolean;
	/** We have what we need to hear them. */
	ready: boolean;
}

let members = $state<CallMember[]>([]);
let code = $state<string[]>([]);

export function getCallSecurity() {
	return {
		/** Everyone LiveKit says is here besides you, shown or not elsewhere. */
		get members() {
			return members;
		},
		/** Empty until someone else is in the call. */
		get code() {
			return code;
		},
		get settling() {
			return members.some((m) => m.hasKey && !m.ready);
		}
	};
}

class CallKeyProvider extends BaseKeyProvider {
	private ownIndex = 0;

	constructor() {
		// A wrong or late key drops frames; it must never lead to guessing at
		// the next one or giving up on the person.
		super({ ratchetWindowSize: 0, failureTolerance: -1, keyringSize: KEYRING, keySize: 256 });
	}

	async set(did: string, key: MediaKey, own = false): Promise<void> {
		const index = key.epoch % KEYRING;
		const material = await crypto.subtle.importKey('raw', key.bytes, 'HKDF', false, [
			'deriveBits',
			'deriveKey'
		]);
		if (own) this.ownIndex = index;
		this.onSetEncryptionKey(material, did, index);
	}

	/**
	 * After a reconnect LiveKit goes back to this one. By default that's the
	 * last key set for anybody, which could be an old one of ours.
	 */
	override getLatestManuallySetKeyIndex(): number {
		return this.ownIndex;
	}
}

interface Peer {
	sid: string;
	publicKey: string;
	shared: Promise<CryptoKey>;
	epoch: number;
	ready: boolean;
	/** Something they sent couldn't be decrypted, so ask for their key again. */
	missed: boolean;
}

function publicKeyOf(participant: Participant): string | null {
	try {
		const { public_key } = JSON.parse(participant.metadata ?? '') as { public_key?: unknown };
		return typeof public_key === 'string' ? public_key : null;
	} catch {
		return null;
	}
}

function startWorker(): Worker {
	const worker = new Worker(new URL('livekit-client/e2ee-worker', import.meta.url), {
		type: 'module'
	});
	// LiveKit switches encryption off for a person when the server says their
	// track isn't encrypted, and would do it for you if the server invented
	// someone with your name. Here it is only ever on, so anything that isn't
	// encrypted gets dropped instead of played.
	const post = worker.postMessage.bind(worker) as (message: unknown, options?: unknown) => void;
	worker.postMessage = (message: { kind?: string; data?: object }, options?: unknown) =>
		post(
			message.kind === 'enable'
				? { ...message, data: { ...message.data, enabled: true } }
				: message,
			options
		);
	return worker;
}

export class CallEncryption {
	readonly keyProvider = new CallKeyProvider();
	readonly worker = startWorker();

	private readonly peers = new Map<string, Peer>();
	private room: Room | null = null;
	private latest = createMediaKey(0);
	/** Who `latest` was made for. Someone newer has to wait for the next key. */
	private recipients = new Set<Peer>();
	private changing = false;
	private changeAgain = false;
	private askTimer: ReturnType<typeof setInterval> | null = null;

	private constructor(
		private readonly call: string,
		private readonly did: string,
		private readonly pair: CallKeyPair
	) {}

	static async create(call: string, did: string): Promise<CallEncryption> {
		if (!isE2EESupported()) {
			throw new Error("This browser can't encrypt calls. Update it, or use another one.");
		}
		return new CallEncryption(call, did, await createCallKeyPair());
	}

	get publicKey(): string {
		return this.pair.publicKey;
	}

	/** Before connecting, so nothing can be sent without a key. */
	async attach(room: Room): Promise<void> {
		this.room = room;
		await this.keyProvider.set(this.did, this.latest, true);
		await room.setE2EEEnabled(true);
		room
			.on(RoomEvent.Connected, () => this.meetEveryone())
			.on(RoomEvent.Reconnected, () => {
				for (const peer of this.peers.values()) peer.missed = true;
				this.ask();
			})
			.on(RoomEvent.ParticipantConnected, (participant) => {
				this.meet(participant);
				this.publish();
				void this.changeKey();
			})
			.on(RoomEvent.ParticipantDisconnected, (participant) => {
				// Someone who rejoined may already be back under the same name.
				if (this.peers.get(participant.identity)?.sid === participant.sid) {
					this.peers.delete(participant.identity);
				}
				this.publish();
				void this.changeKey();
			})
			.on(RoomEvent.EncryptionError, (_error, participant) => {
				const peer = participant && this.peers.get(participant.identity);
				if (peer) peer.missed = true;
			})
			.on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
				if (!participant) return;
				if (topic === KEY_TOPIC) void this.receive(participant, payload);
				if (topic === ASK_TOPIC) this.answer(participant);
			});
		this.askTimer = setInterval(() => this.ask(), ASK_EVERY_MS);
	}

	stop(): void {
		if (this.askTimer) clearInterval(this.askTimer);
		this.room = null;
		this.worker.terminate();
		members = [];
		code = [];
	}

	private meetEveryone(): void {
		for (const participant of this.room?.remoteParticipants.values() ?? []) {
			this.meet(participant);
		}
		this.recipients = new Set(this.peers.values());
		for (const [did, peer] of this.peers) void this.sendKey(did, peer, this.latest);
		this.ask();
		this.publish();
	}

	private meet(participant: RemoteParticipant): void {
		if (this.peers.get(participant.identity)?.sid === participant.sid) return;
		const publicKey = publicKeyOf(participant);
		if (!publicKey || participant.identity === this.did) return;
		const shared = deriveSharedKey(this.pair, publicKey);
		// Awaited wherever it's used; a bad key only means they never get ours.
		shared.catch(() => {});
		this.peers.set(participant.identity, {
			sid: participant.sid,
			publicKey,
			shared,
			epoch: -1,
			ready: false,
			missed: false
		});
	}

	/** A new key for the people here now, so those who left can't listen on. */
	private async changeKey(): Promise<void> {
		if (this.changing) {
			this.changeAgain = true;
			return;
		}
		this.changing = true;
		do {
			this.changeAgain = false;
			const next = createMediaKey(this.latest.epoch + 1);
			this.latest = next;
			this.recipients = new Set(this.peers.values());
			await Promise.all([...this.peers].map(([did, peer]) => this.sendKey(did, peer, next)));
			await new Promise((done) => setTimeout(done, HEAD_START_MS));
			if (!this.room) return;
			await this.keyProvider.set(this.did, next, true);
		} while (this.changeAgain);
		this.changing = false;
	}

	private async sendKey(did: string, peer: Peer, key: MediaKey): Promise<void> {
		try {
			this.send(did, KEY_TOPIC, await sealMediaKey(await peer.shared, this.call, this.did, key));
		} catch {
			// They will ask again.
		}
	}

	private async receive(from: RemoteParticipant, message: Uint8Array): Promise<void> {
		const peer = this.peers.get(from.identity);
		if (!peer) return;
		try {
			const key = await openMediaKey(await peer.shared, this.call, from.identity, message);
			if (key.epoch < peer.epoch || this.peers.get(from.identity) !== peer) return;
			peer.epoch = key.epoch;
			await this.keyProvider.set(from.identity, key);
			peer.ready = true;
			peer.missed = false;
			this.publish();
		} catch {
			// Not sealed for us, or tampered with on the way.
		}
	}

	private answer(asker: RemoteParticipant): void {
		const peer = this.peers.get(asker.identity);
		if (peer && this.recipients.has(peer)) void this.sendKey(asker.identity, peer, this.latest);
	}

	/** Messages can be lost while someone is still connecting. */
	private ask(): void {
		for (const [did, peer] of this.peers) {
			if (!peer.ready || peer.missed) this.send(did, ASK_TOPIC, new Uint8Array([1]));
		}
	}

	private send(did: string, topic: string, data: Uint8Array<ArrayBuffer>): void {
		this.room?.localParticipant
			.publishData(data, { reliable: true, topic, destinationIdentities: [did] })
			.catch(() => {});
	}

	/** Show who is here and the code that goes with them. */
	private publish(): void {
		if (!this.room) return;
		members = [...this.room.remoteParticipants.values()].map(({ identity }) => ({
			did: identity,
			hasKey: this.peers.has(identity),
			ready: this.peers.get(identity)?.ready ?? false
		}));
		const keys = [...this.peers].map(([did, { publicKey }]) => ({ did, publicKey }));
		if (!keys.length) {
			code = [];
			return;
		}
		const room = this.room;
		const latest = keys.map((k) => k.publicKey).join();
		void callCode([{ did: this.did, publicKey: this.publicKey }, ...keys]).then((next) => {
			const current = [...this.peers.values()].map((p) => p.publicKey).join();
			if (this.room === room && current === latest) code = next;
		});
	}
}
