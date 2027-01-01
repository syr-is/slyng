/**
 * Gets everyone's media key to everyone else in a call: who is here, when to
 * change our key, and asking again for keys that got lost. LiveKit carries the
 * messages and encrypts the media, but this knows nothing about it, so the
 * apps and bots can share it.
 */

import {
	callCode,
	createMediaKey,
	openMediaKey,
	sealMediaKey,
	type CallKeyPair,
	type MediaKey
} from './call-keys';
import { hashOf } from './sealing';

export const KEY_TOPIC = 'slyng.call-key.v2';
/** Our ML-KEM key, which others need before they can seal theirs for us. */
export const PQ_KEY_TOPIC = 'slyng.call-key.pq';
export const ASK_TOPIC = 'slyng.call-key.ask';
/** What can be asked for. */
const MEDIA_KEY = 1;
const PQ_KEY = 2;
/** How many of a person's keys are remembered, for frames still arriving. */
export const KEYRING = 16;
/** Time for a new key to arrive before we start using it. */
const HEAD_START_MS = 400;
const ASK_EVERY_MS = 1000;

export interface CallMember {
	did: string;
	/** False when their app didn't send its keys, so they can't hear anyone. */
	hasKey: boolean;
	/** We have what we need to hear them. */
	ready: boolean;
}

/** Someone in the call, the way LiveKit describes them. */
export interface CallParticipant {
	identity: string;
	/** Differs each time they join. */
	sid: string;
	metadata?: string;
}

export interface CallLink {
	/** Reliably, to one person. May fail: whoever misses a key asks again. */
	send(did: string, topic: string, data: Uint8Array<ArrayBuffer>): Promise<unknown>;
	/** Decrypt this person's media with the key or, for `own`, encrypt ours. */
	setKey(did: string, key: MediaKey, own: boolean): Promise<void> | void;
	/** Everyone here besides us. */
	onMembers(members: CallMember[]): void;
	/** The digits to compare, empty until someone else is here. */
	onCode(code: string[]): void;
}

interface Peer {
	sid: string;
	publicKey: string;
	pqKeyHash: string;
	/** Null until it arrived and matched the hash. */
	kemKey: Uint8Array<ArrayBuffer> | null;
	epoch: number;
	ready: boolean;
	/** Something they sent couldn't be decrypted, so ask for their key again. */
	missed: boolean;
}

/** Null unless there are both. A call with one of them would only look protected. */
function keysOf(participant: CallParticipant): Pick<Peer, 'publicKey' | 'pqKeyHash'> | null {
	try {
		const { public_key, pq_key_hash } = JSON.parse(participant.metadata ?? '') as Record<
			string,
			unknown
		>;
		if (typeof public_key !== 'string' || typeof pq_key_hash !== 'string') return null;
		return { publicKey: public_key, pqKeyHash: pq_key_hash };
	} catch {
		return null;
	}
}

export class CallKeyExchange {
	/** Everyone LiveKit says is here, with or without a key. */
	private readonly present = new Map<string, string>();
	private readonly peers = new Map<string, Peer>();
	private latest = createMediaKey(0);
	/** Who `latest` was made for. Someone newer has to wait for the next key. */
	private recipients = new Set<Peer>();
	private changing = false;
	private changeAgain = false;
	private stopped = false;
	private askTimer: ReturnType<typeof setInterval> | null = null;

	constructor(
		private readonly call: string,
		private readonly did: string,
		private readonly pair: CallKeyPair,
		private readonly link: CallLink
	) {}

	/** Before connecting, so nothing can be sent without a key. */
	async start(): Promise<void> {
		await this.link.setKey(this.did, this.latest, true);
		this.askTimer = setInterval(() => this.ask(), ASK_EVERY_MS);
	}

	stop(): void {
		this.stopped = true;
		if (this.askTimer) clearInterval(this.askTimer);
	}

	/** We are in, along with the people who were here already. */
	connected(participants: Iterable<CallParticipant>): void {
		for (const participant of participants) this.meet(participant);
		this.recipients = new Set(this.peers.values());
		// Sends our ML-KEM key along: nobody can answer without it.
		this.ask();
		this.publish();
	}

	/** Keys may have been sent while we were away. */
	reconnected(): void {
		for (const peer of this.peers.values()) peer.missed = true;
		this.ask();
	}

	joined(participant: CallParticipant): void {
		this.meet(participant);
		// At once, so that keys can go both ways as soon as they are in.
		if (this.peers.has(participant.identity)) {
			this.sendPqKey(participant.identity);
			this.send(participant.identity, ASK_TOPIC, new Uint8Array([PQ_KEY]));
		}
		this.publish();
		void this.changeKey();
	}

	left(participant: CallParticipant): void {
		// Someone who rejoined may already be back under the same name.
		const { identity, sid } = participant;
		if (this.present.get(identity) === sid) this.present.delete(identity);
		if (this.peers.get(identity)?.sid === sid) this.peers.delete(identity);
		this.publish();
		void this.changeKey();
	}

	/** Something from this person couldn't be decrypted. */
	missed(did: string): void {
		const peer = this.peers.get(did);
		if (peer) peer.missed = true;
	}

	/** A data message. Ones about something else are ignored. */
	receive(from: string, topic: string | undefined, message: Uint8Array): void {
		const peer = this.peers.get(from);
		if (!peer) return;
		if (topic === KEY_TOPIC) void this.accept(from, peer, message);
		if (topic === PQ_KEY_TOPIC) void this.acceptPqKey(from, peer, message);
		if (topic !== ASK_TOPIC) return;
		if (message[0] === PQ_KEY) this.sendPqKey(from);
		else if (this.recipients.has(peer)) void this.sendKey(from, peer, this.latest);
	}

	private meet(participant: CallParticipant): void {
		const { identity, sid } = participant;
		if (identity === this.did) return;
		this.present.set(identity, sid);
		if (this.peers.get(identity)?.sid === sid) return;
		const keys = keysOf(participant);
		if (!keys) return;
		this.peers.set(identity, {
			sid,
			...keys,
			kemKey: null,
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
			if (this.stopped) return;
			await this.link.setKey(this.did, next, true);
		} while (this.changeAgain);
		this.changing = false;
	}

	private async sendKey(did: string, peer: Peer, key: MediaKey): Promise<void> {
		const { publicKey, kemKey } = peer;
		// They get it once their ML-KEM key is here.
		if (!kemKey) return;
		try {
			const to = { publicKey, kemKey };
			this.send(did, KEY_TOPIC, await sealMediaKey(this.pair, to, this.call, this.did, key));
		} catch {
			// A bad key only means they never get ours.
		}
	}

	private sendPqKey(did: string): void {
		this.send(did, PQ_KEY_TOPIC, this.pair.kem.publicKey);
	}

	/** The hash came with them from the server, and is part of the code to compare. */
	private async acceptPqKey(from: string, peer: Peer, message: Uint8Array): Promise<void> {
		if (peer.kemKey) return;
		const key = message.slice();
		if ((await hashOf(key)) !== peer.pqKeyHash || peer.kemKey) return;
		peer.kemKey = key;
		if (this.peers.get(from) !== peer) return;
		if (this.recipients.has(peer)) void this.sendKey(from, peer, this.latest);
	}

	private async accept(from: string, peer: Peer, message: Uint8Array): Promise<void> {
		try {
			const key = await openMediaKey(this.pair, peer.publicKey, this.call, from, message);
			if (key.epoch < peer.epoch || this.peers.get(from) !== peer) return;
			peer.epoch = key.epoch;
			await this.link.setKey(from, key, false);
			peer.ready = true;
			peer.missed = false;
			this.publish();
		} catch {
			// Not sealed for us, or tampered with on the way.
		}
	}

	/** Messages can be lost while someone is still connecting. */
	private ask(): void {
		for (const [did, peer] of this.peers) {
			if (!peer.kemKey) this.send(did, ASK_TOPIC, new Uint8Array([PQ_KEY]));
			if (peer.ready && !peer.missed) continue;
			// Without a key from them, ours may not have arrived either.
			if (!peer.ready) this.sendPqKey(did);
			this.send(did, ASK_TOPIC, new Uint8Array([MEDIA_KEY]));
		}
	}

	private send(did: string, topic: string, data: Uint8Array<ArrayBuffer>): void {
		if (!this.stopped) this.link.send(did, topic, data).catch(() => {});
	}

	/** Report who is here and the code that goes with them. */
	private publish(): void {
		if (this.stopped) return;
		this.link.onMembers(
			[...this.present.keys()].map((did) => ({
				did,
				hasKey: this.peers.has(did),
				ready: this.peers.get(did)?.ready ?? false
			}))
		);
		const listed = () =>
			[...this.peers].map(([did, { publicKey, pqKeyHash }]) => ({ did, publicKey, pqKeyHash }));
		const keys = listed();
		if (!keys.length) {
			this.link.onCode([]);
			return;
		}
		const { publicKey, pqKeyHash } = this.pair;
		void callCode([{ did: this.did, publicKey, pqKeyHash }, ...keys]).then((next) => {
			const same = JSON.stringify(listed()) === JSON.stringify(keys);
			if (!this.stopped && same) this.link.onCode(next);
		});
	}
}
