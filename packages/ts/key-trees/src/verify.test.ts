import { beforeAll, describe, expect, it } from 'vitest';
import published from '../../../../apps/slyng/docs/static/vectors/key-trees.json';
// By path, as images that are built without it still have to install this package.
import {
	canonicalize as canonicalizeInRust,
	createIdentity,
	generateRootKeypair,
	genesisRootMultibase,
	initCryptoWasm,
	signRoot,
	verifyByRoot,
	verifyRotationChain,
	type RotationStatement
} from '../../idp-crypto/dist/index.mjs';
import {
	canonicalize,
	callFromHeader,
	callToHeader,
	decodeKey,
	decodeMultibase,
	encodeMultibase,
	hashBody,
	idOf,
	isInServers,
	isSignedBy,
	makeAction,
	messageBody,
	newSeed,
	randomText,
	seedSigner,
	signStatement,
	webCryptoSigner,
	type Approval,
	type Grant
} from './index';
import { approvalId, SignedCallSchema, verify, type Evidence, type RootKey } from './verify';

beforeAll(() => initCryptoWasm());

type Case = (typeof published.cases)[number];

function asEvidence({ evidence }: Case): Evidence {
	const { rotations, ...rest } = evidence as unknown as Omit<Evidence, 'roots'> & {
		rotations: RotationStatement[];
	};
	const did = rest.grants[rest.grants.length - 1].did;
	let roots: RootKey[] | null = null;
	try {
		verifyRotationChain(did, rotations);
		roots = [
			{ key: genesisRootMultibase(did), replaced_at: rotations[0]?.rotatedAt },
			...rotations.map((r, i) => ({ key: r.newRoot, replaced_at: rotations[i + 1]?.rotatedAt }))
		];
	} catch {
		// Stays null.
	}
	return { ...rest, roots };
}

it.each(published.cases.map((c) => [c.name, c] as const))(
	'agrees with the published case %s',
	(_, one) => {
		expect(verify(asEvidence(one))).toEqual(one.expected);
	}
);

describe('a first level from signing in', () => {
	const site = 'http://localhost:5274';
	const at = new Date('2027-02-10T12:00:00Z');

	async function person() {
		const { privateKey } = await generateRootKeypair();
		const { did, genesis } = createIdentity(privateKey);
		const siteSeed = seedSigner(newSeed());
		const device = seedSigner(newSeed());
		const text = canonicalize({
			did,
			delegate: siteSeed.key,
			scope: 'platform',
			platform_origin: site,
			platform_name: 'Slyng',
			createdAt: '2027-01-01T00:00:00.000Z'
		});
		const approval: Approval = { text, ...signRoot(text, privateKey) };
		const grant = await signStatement<Grant>(
			{
				type: 'syr.grant/0.1',
				did,
				issuer: siteSeed.key,
				parent: approvalId(approval),
				key: device.key,
				holder: { kind: 'device', id: randomText() },
				host: site,
				sites: [site],
				abilities: ['*'],
				depth: 0,
				issued_at: '2027-02-01T00:00:00.000Z',
				expires_at: null,
				nonce: randomText()
			},
			siteSeed
		);
		const { action } = await makeAction(
			{
				did,
				grant: idOf(grant),
				site,
				action: 'messages.send',
				target: { server: 'server:a', channel: 'channel:a' },
				body: messageBody({ content: 'Hi' })
			},
			device,
			at
		);
		const evidence: Evidence = {
			action,
			grants: [grant],
			approval,
			roots: [{ key: genesis.root }],
			approvedBy: (who, { text: said, ...signed }) =>
				who === did &&
				verifyByRoot(said, signed, { root: genesis.root, pq_root: genesis.pq_root, seq: 0 })
					? genesis.root
					: null,
			revocations: [],
			site_keys: {},
			unreachable: [],
			now: at.toISOString()
		};
		return { evidence, grant, device, siteSeed, did };
	}

	it('works for an ID with a hash, with both signatures', async () => {
		const { evidence } = await person();
		expect(verify(evidence)).toEqual({ result: 'verified' });
		const { pq_signature: _, ...half } = evidence.approval!;
		expect(verify({ ...evidence, approval: half })).toEqual({
			result: 'invalid',
			reason: 'not_the_root'
		});
	});

	it("isn't taken from a statement that is something else", async () => {
		const { evidence } = await person();
		const said = JSON.parse(evidence.approval!.text);
		for (const text of [
			canonicalize({ ...said, type: 'syr.grant/0.1' }),
			canonicalize({ ...said, scope: 'device' }),
			'null'
		]) {
			expect(verify({ ...evidence, approval: { ...evidence.approval!, text } }).result).toBe(
				'invalid'
			);
		}
	});

	it('refuses a grant that is signed by someone else, or that skips the approval', async () => {
		const [{ evidence, grant }, other] = await Promise.all([person(), person()]);
		const forged = await signStatement({ ...grant }, other.siteSeed);
		expect(verify({ ...evidence, grants: [forged] })).toEqual({
			result: 'invalid',
			reason: 'bad_signature'
		});
		expect(verify({ ...evidence, approval: undefined })).toMatchObject({ result: 'invalid' });
		expect(verify({ ...evidence, approval: other.evidence.approval })).toMatchObject({
			result: 'invalid'
		});
	});
});

it('limits servers only for what happens in servers', () => {
	const inServers = ['messages.send', 'reactions.add', 'servers.manage', 'something.new'];
	expect(inServers.filter((id) => !isInServers(id))).toEqual([]);
	expect(['dms.send', 'servers.read', 'profile.write'].filter(isInServers)).toEqual([]);
});

describe('canonical JSON', () => {
	it('is the same as what the site has always signed', () => {
		const odd = {
			b: [1, 1.5, 1e21, 1e-7, -0, 0.1 + 0.2, 123456789012],
			a: { é: '\u2028"\\\n\u0007', z: null, '😀': true, '': '' },
			10: 'ten',
			9: 'nine',
			left_out: undefined
		};
		expect(canonicalize(odd)).toBe(canonicalizeInRust(odd));
	});
	it('sorts names as RFC 8785 says, which the site only differs from for rare letters', () => {
		expect(canonicalize({ '\uFB33': 1, '😀': 2 })).toBe('{"😀":2,"\uFB33":1}');
	});
	it('refuses what has no form', () => {
		for (const bad of [NaN, Infinity, '\uD800', { a: () => 1 }, 1n]) {
			expect(() => canonicalize(bad)).toThrow();
		}
	});
});

describe('keys and signatures', () => {
	it('have one spelling only', () => {
		const zeros = new Uint8Array(64);
		expect(decodeMultibase(encodeMultibase(zeros), 64)).toEqual(zeros);
		const text = encodeMultibase(newSeed());
		expect(() => decodeMultibase(`z1${text.slice(1)}`, 32)).toThrow();
		expect(() => decodeMultibase(text, 31)).toThrow();
		expect(() => decodeKey(encodeMultibase(new Uint8Array(34)))).toThrow();
	});

	it('work with a key that cannot be exported', async () => {
		const pair = (await crypto.subtle.generateKey('Ed25519', false, [
			'sign',
			'verify'
		])) as CryptoKeyPair;
		const signer = await webCryptoSigner(pair);
		const signed = await signStatement({ hello: 'there' }, signer);
		expect(isSignedBy(signed, signer.key)).toBe(true);
		expect(isSignedBy({ ...signed, hello: 'you' } as never, signer.key)).toBe(false);
		await expect(crypto.subtle.exportKey('pkcs8', pair.privateKey)).rejects.toThrow();
	});

	it('refuse a key that fits every signature', () => {
		// The neutral point, for which a signature of zeros would otherwise do.
		const neutral = encodeMultibase(Uint8Array.from([0xed, 1, 1, ...new Array(31).fill(0)]));
		const nothing = encodeMultibase(Uint8Array.from([1, ...new Array(63).fill(0)]));
		expect(isSignedBy({ signature: nothing }, neutral)).toBe(false);
	});
});

it('sends an action in a header, with a salt that fits its body', async () => {
	const body = messageBody({ content: 'Tea 🌿?' });
	const call = await makeAction(
		{
			did: published.did,
			grant: `sha256-${'a'.repeat(43)}`,
			site: 'https://chat.example',
			action: 'messages.send',
			target: { channel: 'channel:a' },
			body
		},
		seedSigner(newSeed())
	);
	const arrived = SignedCallSchema.parse(callFromHeader(callToHeader(call)));
	expect(arrived).toEqual(call);
	expect(arrived.action.body_hash).toBe(hashBody(body, arrived.salt!));
	expect(hashBody(messageBody({ content: 'No' }), arrived.salt!)).not.toBe(call.action.body_hash);
	expect(callFromHeader('%%%')).toBeNull();
	expect(callFromHeader('a'.repeat(50_000))).toBeNull();
});
