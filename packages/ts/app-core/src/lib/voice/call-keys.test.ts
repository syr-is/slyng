import { describe, expect, it } from 'vitest';
import {
	callCode,
	createCallKeyPair,
	createMediaKey,
	deriveSharedKey,
	openMediaKey,
	sealMediaKey
} from './call-keys';

async function pair() {
	const [maren, teo] = await Promise.all([createCallKeyPair(), createCallKeyPair()]);
	return {
		maren,
		teo,
		hers: await deriveSharedKey(maren, teo.publicKey),
		his: await deriveSharedKey(teo, maren.publicKey)
	};
}

describe('sealed keys', () => {
	it('open for the person they were sealed for', async () => {
		const { hers, his } = await pair();
		const key = createMediaKey(7);
		const sealed = await sealMediaKey(hers, 'call', 'maren', key);
		expect(await openMediaKey(his, 'call', 'maren', sealed)).toEqual(key);
	});

	it('stay shut for anyone else', async () => {
		const { maren, hers } = await pair();
		const sealed = await sealMediaKey(hers, 'call', 'maren', createMediaKey(0));
		const other = await deriveSharedKey(await createCallKeyPair(), maren.publicKey);
		await expect(openMediaKey(other, 'call', 'maren', sealed)).rejects.toThrow();
	});

	it('belong to one sender and one call', async () => {
		const { hers, his } = await pair();
		const sealed = await sealMediaKey(hers, 'call', 'maren', createMediaKey(0));
		await expect(openMediaKey(his, 'call', 'teo', sealed)).rejects.toThrow();
		await expect(openMediaKey(his, 'another', 'maren', sealed)).rejects.toThrow();
	});
});

describe('callCode', () => {
	const maren = { did: 'did:maren', publicKey: 'a' };
	const teo = { did: 'did:teo', publicKey: 'b' };

	it('is six groups of five digits, whoever works it out', async () => {
		const code = await callCode([maren, teo]);
		expect(code).toHaveLength(6);
		for (const group of code) expect(group).toMatch(/^\d{5}$/);
		expect(await callCode([teo, maren])).toEqual(code);
	});

	it('changes when a key or the people change', async () => {
		const code = await callCode([maren, teo]);
		expect(await callCode([maren, { ...teo, publicKey: 'c' }])).not.toEqual(code);
		expect(await callCode([maren])).not.toEqual(code);
	});
});
