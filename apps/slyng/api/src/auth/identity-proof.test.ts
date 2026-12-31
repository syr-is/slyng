import {
	canonicalize,
	createIdentity,
	createRootRotation,
	createRotationStatement,
	deriveDid,
	encodeMultibase,
	generateRootKeypair,
	initCryptoWasm,
	sign
} from '@slyng/idp-crypto';
import type { RotationStatement } from '@slyng/types';
import { beforeAll, expect, it } from 'vitest';
import { rootKeyMultibase, signAs } from '../idp/root-key.service';
import { checkApproval, continues, holdsDelegate } from './identity-proof';

const HERE = 'https://slyng.example';
type Keys = Awaited<ReturnType<typeof generateRootKeypair>>;

beforeAll(() => initCryptoWasm());

async function approval(did: string, root: Keys, delegate: string, extra = {}) {
	const statement = canonicalize({
		did,
		delegate,
		scope: 'platform',
		platform_origin: HERE,
		platform_name: 'Slyng',
		createdAt: '2026-12-30T00:00:00.000Z',
		...extra
	});
	return { statement, signature: encodeMultibase(await sign(statement, root.privateKey)) };
}

const replace = (did: string, from: Keys, to: Keys): Promise<RotationStatement> =>
	createRotationStatement(did, 1, rootKeyMultibase(from.publicKey), to.publicKey, from.privateKey);

it('takes an approval only from the identity, for this server and this key', async () => {
	const [mine, theirs, device] = await Promise.all([1, 2, 3].map(() => generateRootKeypair()));
	const did = deriveDid(mine.publicKey);
	const delegate = rootKeyMultibase(device.publicKey);
	const check = (proof: { statement: string; signature: string }) =>
		checkApproval(did, delegate, HERE, { ...proof, rotations: [] });

	expect(await check(await approval(did, mine, delegate))).toEqual([]);
	await expect(check(await approval(did, theirs, delegate))).rejects.toThrow('signed');
	for (const extra of [
		{ platform_origin: 'https://other.example' },
		{ delegate: rootKeyMultibase(theirs.publicKey) },
		{ did: deriveDid(theirs.publicKey) },
		{ scope: 'device' }
	]) {
		await expect(check(await approval(did, mine, delegate, extra))).rejects.toThrow('else');
	}
	const signature = encodeMultibase(await sign('challenge', device.privateKey));
	expect(await holdsDelegate(delegate, 'challenge', signature)).toBe(true);
	expect(await holdsDelegate(delegate, 'another', signature)).toBe(false);
});

it("a replaced key can't sign in, not even with a history of its own", async () => {
	const [old, current, thief] = await Promise.all([1, 2, 3].map(() => generateRootKeypair()));
	const did = deriveDid(old.publicKey);
	const delegate = rootKeyMultibase(thief.publicKey);
	const known = [await replace(did, old, current)];
	const history = await checkApproval(did, delegate, HERE, {
		...(await approval(did, current, delegate)),
		rotations: known
	});
	await expect(
		checkApproval(did, delegate, HERE, {
			...(await approval(did, old, delegate)),
			rotations: known
		})
	).rejects.toThrow('signed');

	const forged = await checkApproval(did, delegate, HERE, {
		...(await approval(did, thief, delegate)),
		rotations: [await replace(did, old, thief)]
	});
	expect(forged).toHaveLength(history.length);
	expect(continues(history, forged)).toBe(false);
	expect(continues(history, [])).toBe(false);
	expect(continues(history, [...history, 'next'])).toBe(true);
	expect(continues([], history)).toBe(true);
});

it('an ID with a hash needs its record and the signatures of both keys', async () => {
	const [first, now, device] = await Promise.all([1, 2, 3].map(() => generateRootKeypair()));
	const { did, genesis } = createIdentity(first.privateKey);
	const other = createIdentity(first.privateKey);
	const delegate = rootKeyMultibase(device.publicKey);
	const { statement } = await approval(did, first, delegate);
	const check = (proof: object) =>
		checkApproval(did, delegate, HERE, { statement, signature: '', genesis, rotations: [], ...proof });

	const signed = await signAs(did, statement, first.privateKey);
	expect(await check(signed)).toEqual([]);
	await expect(check({ ...signed, pq_signature: undefined })).rejects.toThrow('signed');
	await expect(check({ ...signed, genesis: undefined })).rejects.toThrow();
	await expect(check({ ...signed, genesis: other.genesis })).rejects.toThrow();
	// One of the two keys isn't enough, whichever it is.
	const theirs = await signAs(did, statement, now.privateKey);
	await expect(check({ ...signed, signature: theirs.signature })).rejects.toThrow('signed');
	await expect(check({ ...signed, pq_signature: theirs.pq_signature })).rejects.toThrow('signed');

	const step = createRootRotation({ genesis, rotations: [] }, now.privateKey, first.privateKey);
	const rotations = [step];
	expect(await check({ ...theirs, rotations })).toEqual([step.root]);
	await expect(check({ ...signed, rotations })).rejects.toThrow('signed');
});
