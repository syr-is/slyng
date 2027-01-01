import { describe, expect, it } from 'vitest';
import {
	callCode,
	createCallKeyPair,
	createMediaKey,
	openMediaKey,
	sealMediaKey,
	type CallKeyPair
} from './call-keys';

const people = () => Promise.all([createCallKeyPair(), createCallKeyPair(), createCallKeyPair()]);
const sealFor = (from: CallKeyPair, { publicKey, kem }: CallKeyPair, key = createMediaKey(0)) =>
	sealMediaKey(from, { publicKey, kemKey: kem.publicKey }, 'call', 'maren', key);

describe('sealed keys', () => {
	it('open for the person they were sealed for', async () => {
		const [maren, teo] = await people();
		const key = createMediaKey(7);
		const sealed = await sealFor(maren, teo, key);
		// What the specification promises.
		expect(sealed).toHaveLength(1152);
		expect(await openMediaKey(teo, maren.publicKey, 'call', 'maren', sealed)).toEqual(key);
	});

	it('stay shut for anyone else', async () => {
		const [maren, teo, other] = await people();
		const sealed = await sealFor(maren, teo);
		await expect(openMediaKey(other, maren.publicKey, 'call', 'maren', sealed)).rejects.toThrow();
	});

	it('belong to one sender and one call', async () => {
		const [maren, teo] = await people();
		const sealed = await sealFor(maren, teo);
		await expect(openMediaKey(teo, maren.publicKey, 'call', 'teo', sealed)).rejects.toThrow();
		await expect(openMediaKey(teo, maren.publicKey, 'another', 'maren', sealed)).rejects.toThrow();
	});
});

describe('callCode', () => {
	const maren = { did: 'did:maren', publicKey: 'a', pqKeyHash: 'c' };
	const teo = { did: 'did:teo', publicKey: 'b', pqKeyHash: 'd' };

	it('is six groups of five digits, whoever works it out', async () => {
		const code = await callCode([maren, teo]);
		expect(code).toHaveLength(6);
		for (const group of code) expect(group).toMatch(/^\d{5}$/);
		expect(await callCode([teo, maren])).toEqual(code);
	});

	it('changes when a key or the people change', async () => {
		const code = await callCode([maren, teo]);
		expect(await callCode([maren, { ...teo, publicKey: 'c' }])).not.toEqual(code);
		expect(await callCode([maren, { ...teo, pqKeyHash: 'c' }])).not.toEqual(code);
		expect(await callCode([maren])).not.toEqual(code);
	});
});
