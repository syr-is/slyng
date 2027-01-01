import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCallKeyPair, type MediaKey } from './call-keys';
import {
	ASK_TOPIC,
	CallKeyExchange,
	KEY_TOPIC,
	PQ_KEY_TOPIC,
	type CallMember,
	type CallParticipant
} from './exchange';

/** A call without LiveKit: messages go straight to whoever they are for. */
class FakeCall {
	readonly people = new Map<string, FakePerson>();
	/** Return true to lose a message. */
	lose: (to: string, topic: string) => boolean = () => false;
	/** What the server makes of a message on its way. */
	change: (topic: string, data: Uint8Array) => Uint8Array = (_topic, data) => data;

	async join(did: string, sid = `${did}-1`, keys: 'both' | 'old app' | 'none' = 'both') {
		const pair = await createCallKeyPair();
		const person = new FakePerson(this, did, {
			identity: did,
			sid,
			metadata:
				keys === 'none'
					? undefined
					: JSON.stringify({
							public_key: pair.publicKey,
							...(keys === 'both' ? { pq_key_hash: pair.pqKeyHash } : {})
						})
		});
		person.exchange = new CallKeyExchange('call', did, pair, person);
		await person.exchange.start();
		const others = [...this.people.values()];
		this.people.set(did, person);
		person.exchange.connected(others.map((o) => o.participant));
		for (const other of others) other.exchange.joined(person.participant);
		return person;
	}

	leave(person: FakePerson) {
		person.exchange.stop();
		this.people.delete(person.did);
		for (const other of this.people.values()) other.exchange.left(person.participant);
	}
}

class FakePerson {
	exchange!: CallKeyExchange;
	members: CallMember[] = [];
	code: string[] = [];
	own?: MediaKey;
	/** The newest key we have for each person. */
	readonly keys = new Map<string, MediaKey>();

	constructor(
		private readonly call: FakeCall,
		readonly did: string,
		readonly participant: CallParticipant
	) {}

	async send(to: string, topic: string, data: Uint8Array) {
		if (this.call.lose(to, topic)) return;
		this.call.people.get(to)?.exchange.receive(this.did, topic, this.call.change(topic, data));
	}
	setKey(did: string, key: MediaKey, own: boolean) {
		if (own) this.own = key;
		else this.keys.set(did, key);
	}
	onMembers(members: CallMember[]) {
		this.members = members;
	}
	onCode(code: string[]) {
		this.code = code;
	}
}

const hears = (listener: FakePerson, speaker: FakePerson) =>
	vi.waitFor(() => expect(listener.keys.get(speaker.did)).toEqual(speaker.own), 3000);

describe('CallKeyExchange', () => {
	let call: FakeCall;
	afterEach(() => call.people.forEach((p) => p.exchange.stop()));

	it('gives everyone the key the others are using', async () => {
		call = new FakeCall();
		const maren = await call.join('maren');
		const teo = await call.join('teo');
		await hears(maren, teo);
		await hears(teo, maren);
		await vi.waitFor(() => expect(maren.code).toHaveLength(6));
		expect(teo.code).toEqual(maren.code);
		expect(maren.members).toEqual([{ did: 'teo', hasKey: true, ready: true }]);
	});

	it('changes keys when someone joins and when they leave', async () => {
		call = new FakeCall();
		const maren = await call.join('maren');
		const teo = await call.join('teo');
		await vi.waitFor(() => expect(maren.own?.epoch).toBe(1));
		const priya = await call.join('priya');
		await vi.waitFor(() => expect(maren.own?.epoch).toBe(2));
		await hears(priya, maren);

		call.leave(priya);
		await vi.waitFor(() => expect(maren.own?.epoch).toBe(3));
		await hears(teo, maren);
		await hears(maren, teo);
		expect(priya.keys.get('maren')?.epoch).toBe(2);
	});

	it('asks again for a key that got lost', async () => {
		call = new FakeCall();
		let lost = 0;
		call.lose = (to, topic) => to === 'teo' && topic === KEY_TOPIC && lost++ < 2;
		const maren = await call.join('maren');
		const teo = await call.join('teo');
		await hears(teo, maren);
		expect(lost).toBeGreaterThan(2);
	});

	it('is quick, also when a joiner has to be asked', async () => {
		call = new FakeCall();
		// Until they are connected themselves, nothing reaches someone new.
		let deaf = '';
		call.lose = (to) => to === deaf;
		const maren = await call.join('maren');
		deaf = 'teo';
		const teo = await call.join('teo');
		deaf = '';
		const since = performance.now();
		await hears(teo, maren);
		await hears(maren, teo);
		expect(performance.now() - since).toBeLessThan(1900);
	});

	it.each([PQ_KEY_TOPIC, ASK_TOPIC])(
		'gets over losing messages on %s',
		async (lossy) => {
			call = new FakeCall();
			let lost = 0;
			call.lose = (_to, topic) => topic === lossy && lost++ < 4;
			const maren = await call.join('maren');
			const teo = await call.join('teo');
			await vi.waitFor(() => expect(maren.keys.get('teo')).toEqual(teo.own), 8000);
			await vi.waitFor(() => expect(teo.keys.get('maren')).toEqual(maren.own), 8000);
			expect(lost).toBeGreaterThanOrEqual(4);
		},
		20_000
	);

	it('sends nothing to an ML-KEM key that differs from its hash', async () => {
		call = new FakeCall();
		const planted = (await createCallKeyPair()).kem.publicKey;
		const sealed: string[] = [];
		call.lose = (to, topic) => topic === KEY_TOPIC && !!sealed.push(to) && false;
		call.change = (topic, data) => (topic === PQ_KEY_TOPIC ? planted : data);
		const maren = await call.join('maren');
		const teo = await call.join('teo');
		await vi.waitFor(() => expect(maren.own?.epoch).toBe(1));
		await new Promise((done) => setTimeout(done, 1200));
		expect(sealed).toEqual([]);
		expect(teo.keys.size + maren.keys.size).toBe(0);
		// The same people once the server stops.
		call.change = (_topic, data) => data;
		await hears(teo, maren);
	});

	it('settles after people came and went quickly', async () => {
		call = new FakeCall();
		const maren = await call.join('maren');
		const teo = await call.join('teo');
		for (let i = 0; i < 6; i++) {
			const priya = await call.join('priya', `visit-${i}`);
			if (i % 2) await new Promise((done) => setTimeout(done, 60));
			call.leave(priya);
		}
		const last = await call.join('priya', 'stays');
		await new Promise((done) => setTimeout(done, 1300));
		const everyone = [maren, teo, last];
		for (const a of everyone) for (const b of everyone) if (a !== b) await hears(a, b);
		await vi.waitFor(() => expect(last.code).toEqual(maren.code));
	});

	it.each(['old app', 'none'] as const)('sends nothing to someone with keys: %s', async (keys) => {
		call = new FakeCall();
		const maren = await call.join('maren');
		const stranger = await call.join('stranger', 's1', keys);
		await vi.waitFor(() => expect(maren.own?.epoch).toBe(1));
		expect(maren.members).toEqual([{ did: 'stranger', hasKey: false, ready: false }]);
		expect(maren.code).toEqual([]);
		expect(stranger.keys.size).toBe(0);
	});

	it('keeps someone who is back before their old connection is gone', async () => {
		call = new FakeCall();
		const maren = await call.join('maren');
		const before = await call.join('teo', 'first');
		const after = await call.join('teo', 'second');
		maren.exchange.left(before.participant);
		before.exchange.stop();
		await hears(maren, after);
		await hears(after, maren);
		expect(maren.members).toHaveLength(1);
	});
});
