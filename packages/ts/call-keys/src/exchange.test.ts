import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCallKeyPair, type MediaKey } from './call-keys';
import { CallKeyExchange, KEY_TOPIC, type CallMember, type CallParticipant } from './exchange';

/** A call without LiveKit: messages go straight to whoever they are for. */
class FakeCall {
	readonly people = new Map<string, FakePerson>();
	/** Return true to lose a message. */
	lose: (to: string, topic: string) => boolean = () => false;

	async join(did: string, sid = `${did}-1`, withKey = true) {
		const pair = await createCallKeyPair();
		const person = new FakePerson(this, did, {
			identity: did,
			sid,
			metadata: withKey ? JSON.stringify({ public_key: pair.publicKey }) : undefined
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
		this.call.people.get(to)?.exchange.receive(this.did, topic, data);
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

	it('shows people without a key and sends them nothing', async () => {
		call = new FakeCall();
		const maren = await call.join('maren');
		const stranger = await call.join('stranger', 's1', false);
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
