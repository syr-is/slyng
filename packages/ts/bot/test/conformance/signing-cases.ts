/**
 * Makes `signing.json` and `statements.json` of packages/rust/slyng-bot-core/conformance with @slyng/key-trees, which is
 * what the site checks signatures with. So the core has to come to the same, byte for byte.
 */
import { createPrivateKey, sign } from 'node:crypto';
import { fromJSON } from '@grpc/proto-loader';
import {
	actionsFor,
	callBody,
	CALLS,
	callToText,
	canonicalize,
	hashBody,
	idOf,
	makeProof,
	seedSigner,
	seedToText,
	signStatement,
	TARGET_FIELDS,
	toBase64Url,
	type Action,
	type CallName,
	type CallSpec,
	type Grant
} from '@slyng/key-trees';
import { BOT_PROTO } from '../../src/bot-proto';
import { botService } from '../../src/rpc';

const SITE = 'https://chat.example';
const INES = 'did:syr:z6MkInes';
const NOW = Date.parse('2027-03-04T05:06:07.089Z');
const bytes = (length: number, start: number) =>
	Uint8Array.from({ length }, (_, i) => (start + i * 7) % 256);
const hex = (of: Uint8Array) => ({ hex: Buffer.from(of).toString('hex') });

const seed = bytes(32, 1);
const key = seedToText(seed);
const signer = seedSigner(seed);
const who = { did: INES, grant: `sha256-${'g'.repeat(43)}`, site: SITE, key };

const at = { channelId: 'channel:a', messageId: 'message:b' };
const them = { serverId: 'server:s', userId: 'did:syr:z6MkBo' };
const body = {
	content: 'Zoë wrote "hi" \\ \u0001\u2028 👋\n',
	replyTo: ['message:1', 'message:2'],
	attachments: [
		{ url: 'https://x/y.png', filename: 'y.png', mimeType: 'image/png', size: 2 ** 40, width: 3 }
	],
	embeds: [{ title: 't', color: '#00ff00', fields: [{ name: 'a', value: 'b', inline: false }] }],
	components: [
		{ components: [{ type: 'button', customId: 'x', label: 'X', disabled: true }] },
		{
			components: [
				{ type: 'select', customId: 'y', options: [{ label: 'l', value: 'v' }], maxValues: 2 }
			]
		}
	]
};
type Place = { serverId?: string; action?: string; edits?: string };
const SERVER: Place = { serverId: 'server:s' };

/** Each call that can be signed, with what it could be asked for. */
const REQUESTS: Record<CallName, [request: object, place?: Place][]> = {
	SendMessage: [
		[{ channelId: 'channel:a', body }, SERVER],
		[{ channelId: 'channel:dm', body: { content: 'hi' } }],
		[{ channelId: 'channel:a', body: {} }, SERVER]
	],
	EditMessage: [
		[
			{ ...at, content: 'new', clearEmbeds: false },
			{ ...SERVER, edits: `sha256-${'e'.repeat(43)}` }
		],
		[{ ...at, embeds: body.embeds, clearComponents: true }]
	],
	DeleteMessage: [[at, SERVER], [at], [at, { ...SERVER, action: 'messages.moderate' }]],
	PinMessage: [[at, SERVER]],
	UnpinMessage: [[at, SERVER]],
	AddReaction: [
		[{ ...at, value: '👍' }, SERVER],
		[{ ...at, value: 'cat', kind: 'custom_emoji', imageUrl: 'https://x/cat.png' }, SERVER]
	],
	RemoveReaction: [[{ ...at, value: '👍', kind: 'unicode' }, SERVER]],
	VotePoll: [
		[{ ...at, options: ['1', '2'] }, SERVER],
		[{ ...at, options: [] }, SERVER]
	],
	CreateThread: [[{ ...at, name: 'Talk' }, SERVER]],
	UpdateThread: [[{ threadId: 'channel:t', archived: false }, SERVER]],
	ListMessages: [
		[{ channelId: 'channel:a', limit: 5, before: 'message:9' }, SERVER],
		[{ channelId: 'channel:dm' }]
	],
	GetMessage: [[at, SERVER]],
	ListPins: [[{ channelId: 'channel:a' }, SERVER]],
	ListDirectMessages: [[{}]],
	OpenDirectMessage: [[{ userId: 'did:syr:z6MkBo' }]],
	KickMember: [[{ ...them, reason: 'spam' }], [{ ...them, reason: '' }], [them]],
	BanMember: [[{ ...them, reason: 'spam', deleteSeconds: 3600 }], [{ ...them, deleteSeconds: 0 }]],
	UnbanMember: [[them]],
	TimeoutMember: [[{ ...them, seconds: 60 }]],
	RemoveTimeout: [[them]],
	ListServers: [[{}]],
	UpdateServer: [[{ serverId: 'server:s', name: 'New', description: '' }]],
	CreateChannel: [
		[{ serverId: 'server:s', name: 'talk', type: 'voice', categoryId: 'category:c' }]
	],
	UpdateChannel: [
		[{ channelId: 'channel:a', topic: 'Things', categoryId: '', slowModeSeconds: 0 }, SERVER]
	],
	DeleteChannel: [[{ channelId: 'channel:a' }, SERVER]],
	ReorderChannels: [[{ serverId: 'server:s', ids: ['channel:b', 'channel:a'] }]],
	CreateCategory: [[{ serverId: 'server:s', name: 'Games' }]],
	UpdateCategory: [[{ categoryId: 'category:c', name: 'Play' }, SERVER]],
	DeleteCategory: [[{ categoryId: 'category:c' }, SERVER]],
	CreateRole: [[{ serverId: 'server:s', name: 'Mod', color: '#123456', permissionsAllow: '3' }]],
	UpdateRole: [[{ roleId: 'role:r', name: 'Admin' }, SERVER]],
	DeleteRole: [[{ roleId: 'role:r' }, SERVER]]
};

type Definitions = Record<
	string,
	{ requestSerialize(value: unknown): Buffer; requestDeserialize(bytes: Buffer): object }
>;
/** As the API reads requests. */
const site = fromJSON(BOT_PROTO as Parameters<typeof fromJSON>[0], {
	keepCase: true,
	longs: Number,
	arrays: true,
	oneofs: true
})['slyng.bot.v1.Bot'] as unknown as Definitions;

/** Without the notes the decoder makes about fields that can be left out. */
function sent(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sent);
	if (typeof value !== 'object' || value === null) return value;
	const members = Object.entries(value).filter(([name]) => !name.startsWith('_'));
	return Object.fromEntries(members.map(([name, item]) => [name, sent(item)]));
}

async function signed(call: CallName, request: object, place: Place = {}) {
	const ours = botService().service as unknown as Definitions;
	const wire = ours[call].requestSerialize(request);
	const fields = sent(site[call].requestDeserialize(wire)) as Record<string, unknown>;
	fields.channel_id ??= fields.thread_id;
	const server = place.serverId ?? (fields.server_id as string | undefined);
	const spec: CallSpec = CALLS[call];
	const target: Record<string, string> = server ? { server } : {};
	for (const part of spec.target) target[part] = String(fields[TARGET_FIELDS[part]]);
	const entropy = bytes(36, 200);
	const salt = toBase64Url(entropy.subarray(0, 18));
	const said = 'body' in fields ? (fields.body as Record<string, unknown>) : fields;
	const action: Action = {
		type: 'syr.action/0.1',
		did: who.did,
		grant: who.grant,
		site: SITE,
		action: place.action ?? actionsFor(call, !!server)[0] ?? spec.actions[0],
		target,
		key: signer.key,
		body_hash: hashBody(callBody(call, said, place.edits ?? null), salt),
		issued_at: new Date(NOW).toISOString(),
		nonce: toBase64Url(entropy.subarray(18))
	};
	return {
		name: `signs ${call}, ${JSON.stringify(place)}`,
		call: 'signing.signCall',
		args: [call, hex(wire), who, place, NOW, hex(entropy)],
		gives: callToText({ action: await signStatement(action, signer), salt })
	};
}

export async function signingCases() {
	const cases: object[] = [
		{ name: 'makes a key', call: 'signing.newKey', args: [hex(seed)], gives: key },
		{
			name: 'knows its public half',
			call: 'signing.publicKey',
			args: [`  ${key}\n`],
			gives: signer.key
		}
	];
	for (const [call, requests] of Object.entries(REQUESTS)) {
		for (const [request, place] of requests) {
			cases.push(await signed(call as CallName, request, place));
		}
	}
	const text = (value: object) => callToText(value as never);
	const challenge = 'c'.repeat(24);
	const proof = await makeProof({ bot: who.did, site: SITE, challenge }, signer);
	cases.push({
		name: 'shows that it has the key',
		call: 'signing.keyProof',
		args: [who.did, SITE, challenge, key],
		gives: text(proof)
	});

	const entropy = bytes(50, 90);
	const fresh = entropy.subarray(0, 32);
	const request = async (options: Record<string, unknown>, more: object) => {
		const statement = {
			type: 'syr.grant-request/0.1',
			bot: who.did,
			key: seedSigner(fresh).key,
			site: SITE,
			person: options.person,
			depth: 0,
			issued_at: new Date(NOW).toISOString(),
			expires_at: new Date(NOW + 600_000).toISOString(),
			nonce: toBase64Url(entropy.subarray(32)),
			...more
		};
		cases.push({
			name: `asks for ${JSON.stringify(options)}`,
			call: 'signing.ask',
			args: [who, JSON.stringify(options), NOW, hex(entropy)],
			gives: {
				request: text(await signStatement(statement, signer)),
				key: seedToText(fresh),
				expiresAt: NOW + 600_000
			}
		});
	};
	await request({ person: INES }, { identity: 'private', abilities: [], suggested_days: null });
	await request(
		{
			person: INES,
			abilities: [
				{ id: 'messages.send', why: 'To post', required: true },
				{ id: 'dms.read', why: 'To read' }
			],
			servers: ['server:s'],
			days: 30,
			returnTo: 'https://bot.example/back?a=1',
			state: 'ö'
		},
		{
			identity: 'site',
			abilities: [
				{ id: 'messages.send', why: 'To post', required: true },
				{ id: 'dms.read', why: 'To read', required: false }
			],
			servers: ['server:s'],
			suggested_days: 30,
			return_to: 'https://bot.example/back?a=1',
			state: 'ö'
		}
	);

	const grant: Grant = {
		type: 'syr.grant/0.1',
		did: INES,
		issuer: signer.key,
		parent: null,
		key: seedSigner(fresh).key,
		holder: { kind: 'bot', id: who.did },
		host: SITE,
		sites: [SITE],
		abilities: ['messages.send'],
		depth: 0,
		issued_at: new Date(NOW).toISOString(),
		expires_at: null,
		nonce: 'n'.repeat(24)
	};
	for (const more of [{}, { servers: ['server:s'], expires_at: '2027-04-04T05:06:07.089Z' }]) {
		const full = await signStatement({ ...grant, ...more }, signer);
		cases.push({
			name: `reads a grant with ${JSON.stringify(more)}`,
			call: 'signing.readAnswer',
			args: ['granted', JSON.stringify(full), null, key],
			gives: {
				tag: 'grant',
				val: {
					id: idOf(full),
					did: INES,
					site: SITE,
					key,
					abilities: ['messages.send'],
					servers: full.servers ?? null,
					expiresAt: full.expires_at
				}
			}
		});
	}
	return cases;
}

/** Only the crate runs these: nobody else writes canonical JSON. */
export const canonicalCases = () =>
	[
		'{"b":1,"a":[],"B":{},"a b":null,"a\\"":1,"a!":2}',
		'{"\\ufb33":1,"😀":2,"\\u20ac":3,"ö":4,"\\u0000":5}',
		'[0,-0,1.0,1e21,1e-7,123456789012345680000,9007199254740993,0.1,5e-324,1.7976931348623157e308]',
		'["\\u0000\\b\\t\\n\\f\\r\\u001f\\u007f\\u2028\\/\\\\é👋"]',
		'[true,false,null,"",[[]],{"":{}}]'
	].map((json) => ({ json, text: canonicalize(JSON.parse(json)) }));

/** What websites check, signed by a site. */
export async function statementCases() {
	const cases: object[] = [];
	const add = (name: string, call: string, args: unknown[], gives: unknown) =>
		cases.push({ name, call: `statements.${call}`, args, gives });
	const problem = (code: string, message: string) => ({ throws: { code, message } });
	const iso = (ms: number) => new Date(NOW + ms).toISOString();

	const launch = {
		type: 'slyng.dashboard-launch/0.1',
		site: SITE,
		site_key: signer.key,
		audience: 'https://dash.example',
		bot: who.did,
		private_id: 'pid_1',
		surface: 'channel',
		server_id: 'server:s',
		nonce: 'nonce-12345',
		issued_at: iso(0),
		expires_at: iso(300_000),
		profile: { did: INES, display_name: 'Zoë "Z" 👋', avatar: 'https://a.example/ü.png' }
	};
	const expected = {
		site: SITE,
		audience: 'https://dash.example',
		bot: who.did,
		nonce: launch.nonce
	};
	const read = async (name: string, changes: object, gives: unknown, now = NOW) =>
		add(
			`dashboard: ${name}`,
			'readLaunch',
			[JSON.stringify(await signStatement({ ...launch, ...changes }, signer)), expected, now],
			gives
		);
	const old = problem('expired', 'The statement is too old, or not valid yet');
	const odd = problem('invalid', "That isn't a dashboard statement");
	await read('is fine', {}, signer.key);
	await read(
		'another site',
		{ site: 'https://evil.example' },
		problem('wrong_site', 'The statement is from another site')
	);
	await read(
		'another dashboard',
		{ audience: SITE },
		problem('wrong_audience', 'The statement is for another dashboard')
	);
	await read(
		'another bot',
		{ bot: 'did:syr:z6MkBo' },
		problem('wrong_bot', 'The statement is for another bot')
	);
	await read(
		'another nonce',
		{ nonce: 'x' },
		problem('wrong_nonce', 'The nonce is not the one you made')
	);
	await read('at its last moment', {}, signer.key, NOW + 299_999);
	await read('over', {}, old, NOW + 300_000);
	await read('from a clock that is ahead', {}, signer.key, NOW - 30_000);
	await read('not yet', {}, old, NOW - 30_001);
	await read('for too long', { expires_at: iso(300_001) }, old);
	await read('without a time', { issued_at: 'soon' }, old);
	await read('another kind', { type: 'slyng.dashboard-launch/9' }, odd);
	await read('something unknown in it', { admin: 'yes' }, odd);
	await read('a profile that is none', { profile: { username: 'x' } }, odd);
	await read('with friends', { friends: [INES, 'did:syr:z6MkBo'] }, signer.key);
	await read('with a list of no friends', { friends: [] }, signer.key);
	await read('friends that are no list', { friends: INES }, odd);
	await read('a friend that is no ID', { friends: [INES, { did: INES }] }, odd);
	await read('a server that is a number', { server_id: 1 }, odd);
	add('dashboard: a list', 'readLaunch', ['[]', expected, NOW], odd);
	add('dashboard: nothing', 'readLaunch', ['', expected, NOW], odd);

	const good = await signStatement(launch, signer);
	const wrong = problem('bad_signature', 'The signature is wrong');
	add('dashboard: a good signature', 'verifyLaunch', [JSON.stringify(good), true], null);
	const friends = ['did:syr:z6MkBo', 'did:syr:z6MkAda'];
	const social = await signStatement({ ...launch, friends }, signer);
	add('dashboard: signed with friends', 'verifyLaunch', [JSON.stringify(social), true], null);
	add(
		'dashboard: a friend added later',
		'verifyLaunch',
		[JSON.stringify({ ...social, friends: [...friends, INES] }), true],
		wrong
	);
	add(
		'dashboard: changed later',
		'verifyLaunch',
		[JSON.stringify({ ...good, private_id: 'pid_2' }), true],
		wrong
	);
	add(
		'dashboard: no signature',
		'verifyLaunch',
		[JSON.stringify({ ...good, signature: 'z' }), true],
		wrong
	);
	add(
		"dashboard: a key that is not the site's",
		'verifyLaunch',
		[JSON.stringify(good), false],
		problem('unknown_key', "The key isn't one of the site's")
	);
	add(
		'dashboard: not an Ed25519 key',
		'verifyLaunch',
		[JSON.stringify({ ...good, site_key: 'z6L' }), true],
		problem('unknown_key', "The site's key isn't an Ed25519 key")
	);
	const document = {
		verificationMethod: [
			{ id: '#1', publicKeyMultibase: 'z1' },
			{ id: '#2', publicKeyMultibase: 'z2' },
			{ id: '#3' }
		],
		authentication: ['#1', '#3']
	};
	add('dashboard: the keys that may sign', 'launchKeys', [JSON.stringify(document)], ['z1']);
	add('dashboard: a document without keys', 'launchKeys', ['{}'], []);

	for (const [age, has, stale] of [
		[null, false, true],
		[0, true, false],
		[0, false, false],
		[30_001, false, true],
		[30_001, true, false],
		[300_000, true, false],
		[300_001, true, true]
	]) {
		add(
			`keys ${age} ms old, ${has ? 'with' : 'without'} the one`,
			'keysAreStale',
			[age, has],
			stale
		);
	}

	const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
	const privateKey = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
	const x = (
		createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' }).export({ format: 'jwk' }) as {
			x: string;
		}
	).x;
	const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
	const seconds = Math.floor(NOW / 1000);
	const claims = {
		iss: SITE,
		sub: 'pid_1',
		aud: who.did,
		iat: seconds,
		exp: seconds + 300,
		nonce: 'nonce-1',
		name: 'Zoë'
	};
	const token = (more: object, header: object = {}) => {
		const text = `${part({ alg: 'EdDSA', typ: 'JWT', kid: 'one', ...header })}.${part({ ...claims, ...more })}`;
		return `${text}.${sign(null, Buffer.from(text), privateKey).toString('base64url')}`;
	};
	const wanted = { site: SITE, clientId: who.did, nonce: 'nonce-1' };
	const first = (name: string, text: string, gives: unknown, kind = 'id', now = NOW) =>
		add(`token: ${name}`, 'readToken', [text, kind, wanted, now], gives);
	const kind = problem('invalid', 'The token is of another kind, or signed in another way');
	const none = problem('invalid', 'Not a token');
	const late = problem('expired', 'The token is too old, or not valid yet');
	first('is fine', token({}), 'one');
	first('no token', 'a.b', none);
	first('no JSON', 'a.b.c', none);
	first('a list', `${part([])}.${part({})}.c`, none);
	first('another algorithm', token({}, { alg: 'none' }), kind);
	first('a logout token instead', token({}, { typ: 'logout+jwt' }), kind);
	first('an ID token instead', token({}), kind, 'logout');
	first('no key named', token({}, { kid: undefined }), kind);
	first(
		'another site',
		token({ iss: 'https://other.example' }),
		problem('wrong_site', 'The token is from another site')
	);
	first('nobody', token({ sub: '' }), problem('invalid', 'The token names nobody'));
	first('over', token({ exp: seconds }), late);
	first('not yet', token({ iat: seconds + 31 }), late);
	first('made long ago', token({ iat: seconds - 331 }), late);
	first('a time in words', token({ iat: 'now' }), late);

	const second = (
		name: string,
		text: string,
		gives: unknown,
		of = 'id',
		key: string | null = x,
		who = wanted
	) => add(`token: ${name}`, 'verifyToken', [text, of, who, key], gives);
	const LOGOUT = 'http://schemas.openid.net/event/backchannel-logout';
	const out = { nonce: undefined, events: { [LOGOUT]: {} }, jti: 'a' };
	const logout = { typ: 'logout+jwt' };
	const client = problem('wrong_client', 'The token is for another website');
	const nonceProblem = problem('wrong_nonce', 'The nonce is not the one you made');
	second('gives the claims', token({}), JSON.stringify(claims));
	second(
		'no such key',
		token({}),
		problem('unknown_key', "The key isn't one of the site's"),
		'id',
		null
	);
	second('another signature', `${token({}).slice(0, -8)}AAAAAAAA`, wrong);
	second(
		'claims of another token',
		token({ sub: 'pid_2' }).split('.').slice(0, 2).concat(token({}).split('.')[2]).join('.'),
		wrong
	);
	second('another client', token({ aud: 'x' }), client);
	second('several clients', token({ aud: [who.did] }), client);
	second('another nonce', token({ nonce: 'x' }), nonceProblem);
	second('no nonce expected', token({ nonce: '' }), nonceProblem, 'id', x, {
		...wanted,
		nonce: ''
	});
	second('with events', token({ events: {} }), problem('invalid', "That isn't an ID token"));
	second(
		'logout, for several',
		token({ ...out, aud: ['x', who.did] }, logout),
		JSON.stringify({ ...claims, ...out, aud: ['x', who.did] }),
		'logout'
	);
	second('logout, for another', token({ ...out, aud: 'x' }, logout), client, 'logout');
	const notLogout = problem('invalid', "That isn't a logout token");
	second('logout, with a nonce', token({ ...out, nonce: 'n' }, logout), notLogout, 'logout');
	second('logout, without the event', token({ ...out, events: {} }, logout), notLogout, 'logout');
	second('logout, without an ID', token({ ...out, jti: undefined }, logout), notLogout, 'logout');
	const keys = [
		{ kty: 'OKP', crv: 'Ed25519', kid: 'one', x },
		{ kty: 'EC', crv: 'P-256', kid: 'two', x: 'a' },
		{ kty: 'OKP', crv: 'Ed25519', x }
	];
	add('token: the keys of a site', 'tokenKeys', [JSON.stringify({ keys })], [{ kid: 'one', x }]);
	add('token: no keys', 'tokenKeys', ['{}'], []);
	return cases;
}
