/** Makes the test vectors. The keys come from fixed seeds, so it's the same every time. */
import { createHash, createPrivateKey, createPublicKey, sign as nodeSign } from 'node:crypto';
import {
	canonicalize,
	deriveDid,
	ED25519_MULTICODEC_PREFIX,
	encodeMultibase,
	genesisRootMultibase
} from '../../../../packages/ts/idp-crypto/dist/index.mjs';
import { idOf, type Action, type Evidence, type Grant, type Result, type Signed } from './verify';

interface Key {
	name: string;
	seed: string;
	public_key: string;
	raw: Uint8Array;
	sign(text: string): string;
}

function keyFor(name: string): Key {
	const seed = createHash('sha256').update(`slyng docs test vector: ${name}`).digest();
	const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
	const secret = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
	const spki = createPublicKey(secret).export({ format: 'der', type: 'spki' });
	const raw = new Uint8Array(spki.subarray(-32));
	return {
		name,
		seed: seed.toString('hex'),
		public_key: encodeMultibase(new Uint8Array([...ED25519_MULTICODEC_PREFIX, ...raw])),
		raw,
		sign: (text) => encodeMultibase(new Uint8Array(nodeSign(null, Buffer.from(text), secret)))
	};
}

const seal = <T extends object>(statement: T, by: Key): Signed<T> => ({
	...statement,
	signature: by.sign(canonicalize(statement as Record<string, unknown>))
});

export function makeVectors() {
	const [root, newRoot, site, bot, helper, siteKey] = [
		'root',
		'new root',
		'site delegate',
		'bot',
		'bot helper',
		'site receipts'
	].map(keyFor);
	const did = deriveDid(root.raw);
	const HOME = 'https://home.example';
	const SITE = 'https://chat.example';
	const BOT = 'https://bot.example';

	const siteGrant = (changes: Partial<Grant> = {}, by = root) =>
		seal<Grant>(
			{
				type: 'slyng.grant/0.1',
				did,
				issuer: by.public_key,
				parent: null,
				key: site.public_key,
				holder: { kind: 'site', id: SITE },
				host: HOME,
				sites: [SITE],
				abilities: ['*'],
				depth: 3,
				issued_at: '2027-01-01T00:00:00Z',
				expires_at: null,
				nonce: 'c2l0ZS1ub25jZS0wMDAx',
				...changes
			},
			by
		);
	const botGrant = (parent: Signed<Grant>, changes: Partial<Grant> = {}) =>
		seal<Grant>(
			{
				type: 'slyng.grant/0.1',
				did,
				issuer: site.public_key,
				parent: idOf(parent),
				key: bot.public_key,
				holder: { kind: 'bot', id: deriveDid(helper.raw) },
				host: SITE,
				sites: [SITE],
				servers: ['server:books'],
				abilities: ['messages.send', 'reactions.*'],
				depth: 1,
				issued_at: '2027-02-01T00:00:00Z',
				expires_at: '2027-03-03T00:00:00Z',
				nonce: 'Ym90LW5vbmNlLTAwMDAx',
				...changes
			},
			site
		);
	const act = (grant: Signed<Grant>, changes: Partial<Action> = {}, by = bot) =>
		seal<Action>(
			{
				type: 'slyng.action/0.1',
				did,
				key: by.public_key,
				grant: idOf(grant),
				site: SITE,
				action: 'messages.send',
				target: { server: 'server:books', channel: 'channel:general' },
				body_hash: `sha256-${createHash('sha256').update('{"content":"Hello","kind":"send","salt":"c2FsdC1mb3ItaGVsbG8x"}').digest('base64url')}`,
				issued_at: '2027-02-10T12:00:00Z',
				nonce: 'YWN0aW9uLW5vbmNlLTAx',
				...changes
			},
			by
		);
	const receive = (action: Signed<Action>, received_at = '2027-02-10T12:00:01Z') =>
		seal(
			{
				type: 'slyng.receipt/0.1' as const,
				action: idOf(action),
				site: SITE,
				site_key: siteKey.public_key,
				received_at
			},
			siteKey
		);
	const end = (
		grant: Signed<Grant>,
		by: Key,
		mode: 'ended' | 'compromised',
		revoked_at: string,
		since?: string
	) =>
		seal(
			{
				type: 'slyng.revocation/0.1' as const,
				did,
				grant: idOf(grant),
				issuer: by.public_key,
				mode,
				revoked_at,
				...(since ? { since } : {})
			},
			by
		);

	const S = siteGrant();
	const B = botGrant(S);
	const A = act(B);
	const base: Evidence = {
		action: A,
		grants: [B, S],
		rotations: [],
		revocations: [],
		receipt: receive(A),
		site_keys: { [SITE]: [siteKey.public_key] },
		unreachable: [],
		now: '2027-02-11T00:00:00Z'
	};
	const cases: { name: string; about: string; evidence: Evidence; expected: Result }[] = [];
	const add = (name: string, about: string, changes: Partial<Evidence>, expected: Result) =>
		cases.push({ name, about, evidence: { ...base, ...changes }, expected });
	const chain = (S2: Signed<Grant>, B2: Signed<Grant>, change: Partial<Action> = {}) => {
		const action = act(B2, change);
		return { grants: [B2, S2], action, receipt: receive(action) };
	};
	const invalid = (reason: string): Result => ({ result: 'invalid', reason });

	add('valid', 'A bot posts for someone, from root key to message.', {}, { result: 'verified' });
	const { receipt: _, ...live } = base;
	cases.push({
		name: 'valid-live',
		about: 'The same as it arrives, before the site has written a receipt.',
		evidence: { ...live, now: '2027-02-10T12:00:01Z' },
		expected: { result: 'verified' }
	});
	add(
		'host-silent',
		"The home of the site's key doesn't answer.",
		{ unreachable: [HOME] },
		{ result: 'verified_up_to', host: SITE }
	);
	add(
		'all-silent',
		'Neither the site nor the home answers, so only the signatures are known.',
		{ unreachable: [HOME, SITE] },
		{ result: 'verified_up_to', host: null }
	);
	add(
		'expired-later',
		'The grant has run out since, but was good when the bot used it.',
		{ now: '2027-04-01T00:00:00Z' },
		{ result: 'expired' }
	);
	add(
		'used-after-expiry',
		'The bot goes on after its grant ran out.',
		(() => {
			const action = act(B, { issued_at: '2027-03-04T00:00:00Z' });
			return {
				action,
				receipt: receive(action, '2027-03-04T00:00:01Z'),
				now: '2027-03-05T00:00:00Z'
			};
		})(),
		invalid('expired')
	);
	add(
		'ended-later',
		'The person ended the grant the day after. What came before stays good.',
		{ revocations: [end(B, site, 'ended', '2027-02-11T00:00:00Z')], now: '2027-02-12T00:00:00Z' },
		{ result: 'verified' }
	);
	add(
		'ended-before',
		'The person ended the grant, and the bot tries again.',
		{ revocations: [end(B, site, 'ended', '2027-02-10T11:00:00Z')] },
		{ result: 'revoked', grant: idOf(B) }
	);
	add(
		'compromised',
		'The key turned out to be stolen before this message.',
		{
			revocations: [end(B, site, 'compromised', '2027-02-12T00:00:00Z', '2027-02-09T00:00:00Z')],
			now: '2027-02-13T00:00:00Z'
		},
		{ result: 'revoked', grant: idOf(B) }
	);
	add(
		'parent-revoked',
		"The root key ended the site's key, which ends the bot's as well.",
		{ revocations: [end(S, root, 'ended', '2027-02-05T00:00:00Z')] },
		{ result: 'revoked', grant: idOf(S) }
	);
	add(
		'revoked-by-stranger',
		'A key from outside the branch has no say, so this changes nothing.',
		{ revocations: [end(B, helper, 'ended', '2027-02-05T00:00:00Z')] },
		{ result: 'verified' }
	);
	add(
		'rewrites-own-past',
		'A key can end itself, but not call its own past stolen.',
		{ revocations: [end(B, bot, 'compromised', '2027-02-12T00:00:00Z', '2027-01-01T00:00:00Z')] },
		{ result: 'verified' }
	);
	add(
		'no-receipt',
		'An old message nobody wrote down when it came.',
		{ receipt: undefined },
		invalid('no_receipt')
	);
	add(
		'too-many-abilities',
		'The bot is given more than the key above it has.',
		(() => {
			const S2 = siteGrant({ abilities: ['messages.send'] });
			return chain(S2, botGrant(S2, { abilities: ['messages.send', 'members.moderate'] }));
		})(),
		invalid('too_many_abilities')
	);
	add(
		'outlives-parent',
		'The bot is given more time than the key above it has.',
		(() => {
			const S2 = siteGrant({ expires_at: '2027-02-20T00:00:00Z' });
			return chain(S2, botGrant(S2));
		})(),
		invalid('outlives_parent')
	);
	add(
		'too-deep',
		"The site's key may not pass anything on.",
		(() => {
			const S2 = siteGrant({ depth: 0 });
			return chain(S2, botGrant(S2, { depth: 0 }));
		})(),
		invalid('too_deep')
	);
	add(
		'ability-missing',
		'The bot tries to ban someone, which it was never allowed to.',
		chain(S, B, { action: 'members.moderate' }),
		invalid('ability_missing')
	);
	add(
		'wrong-site',
		'A grant for one site is used on another.',
		(() => {
			const S2 = siteGrant({ sites: ['https://other.example'] });
			return chain(S2, botGrant(S2, { sites: ['https://other.example'] }));
		})(),
		invalid('wrong_site')
	);
	add(
		'wrong-server',
		'A grant for one server is used in another.',
		chain(S, B, {
			target: { server: 'server:films', channel: 'channel:general' }
		}),
		invalid('wrong_server')
	);
	add(
		'changed-after-signing',
		'Somebody changed the action after it was signed.',
		{ action: { ...A, target: { server: 'server:books', channel: 'channel:news' } } },
		invalid('bad_signature')
	);

	add(
		'revoked-live',
		'A key was reported stolen with a date still to come. It ends at once anyway.',
		{
			receipt: undefined,
			revocations: [end(B, site, 'compromised', '2027-02-10T12:00:00Z', '2027-02-20T00:00:00Z')],
			now: '2027-02-10T12:00:00Z'
		},
		{ result: 'revoked', grant: idOf(B) }
	);
	add(
		'since-too-late',
		'The date in `since` is after the revocation, which counts from its own date then.',
		{
			revocations: [end(B, site, 'compromised', '2027-02-10T11:00:00Z', '2027-02-20T00:00:00Z')]
		},
		{ result: 'revoked', grant: idOf(B) }
	);
	add(
		'wrong-host',
		'A stolen key passes itself on, and names a host that will never report an end.',
		chain(S, botGrant(S, { host: 'https://evil.example' })),
		invalid('wrong_host')
	);
	add(
		'not-started',
		'The grant only starts next month.',
		chain(S, botGrant(S, { issued_at: '2027-03-01T00:00:00Z' })),
		invalid('not_started')
	);
	add(
		'wrong-form',
		'The action has a member that nobody knows.',
		{ action: { ...A, extra: 'x' } as Signed<Action> },
		invalid('bad_format')
	);

	const own = (changes: Partial<Grant> = {}) =>
		seal<Grant>(
			{
				type: 'slyng.grant/0.1',
				did: deriveDid(helper.raw),
				issuer: siteKey.public_key,
				parent: null,
				key: bot.public_key,
				holder: { kind: 'bot', id: deriveDid(helper.raw) },
				host: SITE,
				sites: [SITE],
				abilities: ['*'],
				depth: 0,
				issued_at: '2027-02-01T00:00:00Z',
				expires_at: null,
				nonce: 'b3duLWtleS1ub25jZS0x',
				...changes
			},
			siteKey
		);
	const asItself = (grant: Signed<Grant>) => {
		const action = act(grant, { did: grant.did });
		return { grants: [grant], action, receipt: receive(action) };
	};
	add(
		'bot-as-itself',
		'A bot signs with its own key, which only its site vouches for.',
		asItself(own()),
		{ result: 'verified_up_to', host: SITE }
	);
	add(
		'site-poses-as-root',
		'A site signs a first grant for a person, as if it had their root key.',
		asItself(own({ did })),
		invalid('not_the_root')
	);

	const hop = {
		did,
		seq: 1,
		prevRoot: genesisRootMultibase(did),
		newRoot: newRoot.public_key,
		rotatedAt: '2027-02-15T00:00:00Z'
	};
	const rotations = [seal(hop, root)];
	add(
		'root-replaced-later',
		'The root key was replaced after this message, which stays good.',
		{ rotations, now: '2027-02-16T00:00:00Z' },
		{ result: 'verified' }
	);
	add(
		'old-root-revokes',
		'The replaced root key calls an old grant stolen. It has no say any more.',
		{
			rotations,
			revocations: [end(S, root, 'compromised', '2027-02-16T00:00:00Z')],
			now: '2027-02-17T00:00:00Z'
		},
		{ result: 'verified' }
	);
	add(
		'root-replaced-before',
		'The root key was replaced, and the old branch is still being used.',
		(() => {
			const action = act(B, { issued_at: '2027-02-16T00:00:00Z' });
			return {
				rotations,
				action,
				receipt: receive(action, '2027-02-16T00:00:01Z'),
				now: '2027-02-17T00:00:00Z'
			};
		})(),
		invalid('root_replaced')
	);
	add(
		'approved-again',
		'After that, the new root key approved the same keys again.',
		(() => {
			const S2 = siteGrant(
				{ issued_at: '2027-02-15T01:00:00Z', issuer: newRoot.public_key },
				newRoot
			);
			const B2 = botGrant(S2, { issued_at: '2027-02-15T01:01:00Z' });
			const action = act(B2, { issued_at: '2027-02-16T00:00:00Z' });
			return {
				rotations,
				grants: [B2, S2],
				action,
				receipt: receive(action, '2027-02-16T00:00:01Z'),
				now: '2027-02-17T00:00:00Z'
			};
		})(),
		{ result: 'verified' }
	);

	return {
		spec: '0.1',
		about:
			'Test vectors for the planned key tree specifications (Slyng 1.4). They may change until then. The seeds are public, so never use these keys.',
		did,
		keys: [root, newRoot, site, bot, helper, siteKey].map(({ name, seed, public_key }) => ({
			name,
			seed,
			public_key
		})),
		cases
	};
}
