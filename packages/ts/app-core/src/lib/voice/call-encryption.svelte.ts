/**
 * End-to-end encryption for calls. LiveKit encrypts the audio and video, and
 * `@slyng/call-keys` decides on the keys. This connects the two.
 *
 * The server passes on everyone's public key and the sealed messages, and can
 * open none of them. It could still hand out a key of its own in place of
 * someone's, which is what comparing `code` rules out.
 */

import {
	BaseKeyProvider,
	RoomEvent,
	isE2EESupported,
	type Room
} from 'livekit-client';
import {
	CallKeyExchange,
	KEYRING,
	StreamBox,
	createCallKeyPair,
	type CallKeyPair,
	type CallMember,
	type MediaKey
} from '@slyng/call-keys';

export type { CallMember };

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

function startWorker(): Worker {
	const worker = new Worker(new URL('./call-worker.js', import.meta.url), {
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
	/** For what isn't sound or video. */
	readonly box: StreamBox;
	/** Hands out copies of what was decrypted. See `call-worker`. */
	readonly tap: MessagePort;

	private readonly keys: CallKeyExchange;
	private room: Room | null = null;

	private constructor(
		call: string,
		did: string,
		private readonly pair: CallKeyPair
	) {
		this.box = new StreamBox(call, did);
		const { port1, port2 } = new MessageChannel();
		this.tap = port1;
		this.worker.postMessage({ kind: 'tap' }, [port2]);
		this.keys = new CallKeyExchange(call, did, pair, {
			send: async (to, topic, data) =>
				this.room?.localParticipant.publishData(data, {
					reliable: true,
					topic,
					destinationIdentities: [to]
				}),
			setKey: (of, key, own) => {
				this.box.setKey(of, key);
				return this.keyProvider.set(of, key, own);
			},
			onMembers: (next) => (members = next),
			onCode: (next) => (code = next)
		});
	}

	static async create(call: string, did: string): Promise<CallEncryption> {
		if (!isE2EESupported()) {
			throw new Error("This browser can't encrypt calls. Update it, or use another one.");
		}
		return new CallEncryption(call, did, await createCallKeyPair());
	}

	get publicKey(): string {
		return this.pair.publicKey;
	}

	get pqKeyHash(): string {
		return this.pair.pqKeyHash;
	}

	/** Before connecting, so nothing can be sent without a key. */
	async attach(room: Room): Promise<void> {
		this.room = room;
		await this.keys.start();
		await room.setE2EEEnabled(true);
		room
			.on(RoomEvent.Connected, () => this.keys.connected(room.remoteParticipants.values()))
			.on(RoomEvent.Reconnected, () => this.keys.reconnected())
			.on(RoomEvent.ParticipantConnected, (participant) => this.keys.joined(participant))
			// Whoever is back before LiveKit noticed that they were gone takes the
			// place of their older self, without leaving or joining. Only the keys
			// in the metadata are new.
			.on(RoomEvent.ParticipantMetadataChanged, (_before, participant) => {
				if (!participant.isLocal) this.keys.joined(participant);
			})
			.on(RoomEvent.ParticipantDisconnected, (participant) => this.keys.left(participant))
			.on(RoomEvent.EncryptionError, (_error, participant) => {
				if (participant) this.keys.missed(participant.identity);
			})
			.on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
				if (participant) this.keys.receive(participant.identity, topic, payload);
			});
	}

	/** Asks the browser to send the whole picture of this track, where it encrypts in the worker. */
	sendWholePicture(track: string): void {
		this.worker.postMessage({ kind: 'keyframe', data: { track } });
	}

	stop(): void {
		this.keys.stop();
		this.room = null;
		this.worker.terminate();
		members = [];
		code = [];
	}
}
