import { status } from '@grpc/grpc-js';
import {
	canonicalize,
	hashBody,
	idOf,
	isSignedBy,
	messageBody,
	seedFromText,
	seedSigner,
	signStatement,
	type Grant,
	type GrantRequest,
	type KeyProof,
	type Signed,
	type SignedCall
} from '@slyng/key-trees';
import {
	SignedCallSchema,
	SignedGrantRequestSchema,
	SignedKeyProofSchema
} from '@slyng/key-trees/verify';
import { afterEach, expect, it } from 'vitest';
import { TIMING } from '../src/connection';
import { GrantError, newBotKey, type BotGrant } from '../src/index';
import { cleanUp, connected, message, next, Refusal, type FakeServer } from './fake-server';

afterEach(cleanUp);

/** Not with the code under test. */
const signerOf = (key: string) => seedSigner(seedFromText(key)!);

const SITE = 'https://chat.example';
const INES = 'did:syr:z6MkInes';
const OWN = `sha256-${'o'.repeat(43)}`;

/** Keeps the key it is given, as the site does. */
function site(fake: FakeServer) {
	const kept: { key?: string } = {};
	fake.on.GetKey = () => ({ ...kept, site: SITE, ...(kept.key && { grantId: OWN }) });
	fake.on.StartKey = () => ({ challenge: 'c'.repeat(24), site: SITE });
	fake.on.RegisterKey = ({ proof }) => {
		kept.key = (JSON.parse(proof) as KeyProof).key;
		return fake.on.GetKey!({});
	};
	fake.on.GetGrantAnswer = () => ({});
	fake.on.RequestGrant = ({ request }) => {
		const id = idOf(JSON.parse(request));
		return { id, url: `${SITE}/permissions/${id}` };
	};
	return kept;
}
const grantFor = (key: string): Grant => ({
	type: 'syr.grant/0.1',
	did: INES,
	issuer: 'z6MkSite',
	parent: null,
	key,
	holder: { kind: 'bot', id: 'did:syr:bot' },
	host: SITE,
	sites: [SITE],
	abilities: ['messages.send'],
	depth: 0,
	issued_at: '2027-01-01T00:00:00.000Z',
	expires_at: null,
	nonce: 'n'.repeat(24)
});
const given = (): BotGrant => ({
	id: `sha256-${'g'.repeat(43)}`,
	did: INES,
	site: SITE,
	key: newBotKey(),
	abilities: ['messages.send'],
	servers: null,
	expiresAt: null
});
const signed = (fake: FakeServer, method: string) => {
	const { action } = fake.calls.filter((c) => c.method === method).at(-1)!;
	return action && (JSON.parse(action.toString()) as SignedCall);
};

it('registers its key once, and never sends the private half', async () => {
	const key = newBotKey();
	const { fake, client } = await connected({ key });
	site(fake);
	await client.requestGrant({ person: INES });
	await client.requestGrant({ person: INES });
	const [{ proof }, ...others] = fake.asked('RegisterKey');
	expect(others).toEqual([]);
	const shown = JSON.parse(proof) as Signed<KeyProof>;
	expect(isSignedBy(shown, signerOf(key).key)).toBe(true);
	expect(shown).toMatchObject({ bot: 'did:syr:bot', site: SITE });
	const all = JSON.stringify(fake.calls) + fake.calls.map((c) => String(c.action)).join();
	expect(all).not.toContain(key);
	expect(all).not.toContain(key.slice('slyng_key_'.length));
	// Made for real IDs, the site takes it.
	expect(
		SignedKeyProofSchema.safeParse({ ...shown, bot: INES.replace('Ines', 'nes') }).success
	).toBe(true);
});

it('asks with a new key each time, and turns the answer into a grant', async () => {
	const { fake, client } = await connected({ key: newBotKey() });
	const kept = site(fake);
	const request = await client.requestGrant({
		person: INES,
		abilities: [{ id: 'messages.send', why: 'To post your scores', required: true }],
		days: 30,
		state: 'abc'
	});
	const sent = JSON.parse(fake.asked('RequestGrant')[0].request) as Signed<GrantRequest>;
	expect(isSignedBy(sent, kept.key!)).toBe(true);
	expect(sent).toMatchObject({ identity: 'site', person: INES, depth: 0, state: 'abc' });
	const person = 'did:syr:z6Mk';
	expect(SignedGrantRequestSchema.safeParse({ ...sent, bot: person, person }).success).toBe(true);
	expect(request.button().toJSON()).toMatchObject({ style: 'link', url: request.url });

	const grant = await signStatement(grantFor(sent.key), signerOf(newBotKey()));
	// Also if the news comes before anyone waits for it.
	fake.send({ grantUpdate: { state: 'granted', request: request.id, grant: canonicalize(grant) } });
	const answer = await request.answer();
	expect(answer.grant).toMatchObject({ id: idOf(grant), did: INES, servers: null });
	expect(signerOf(answer.grant!.key).key).toBe(sent.key);
});

it('says so when the person refuses, and when one ends', async () => {
	const { fake, client } = await connected({ key: newBotKey() });
	site(fake);
	const request = await client.requestGrant({ person: INES });
	const answer = request.answer();
	fake.send({ grantUpdate: { state: 'refused', request: request.id, code: 'request_refused' } });
	await expect(answer).rejects.toMatchObject({ name: 'GrantError', grantCode: 'request_refused' });

	const ended = next(client, 'grantEnded');
	fake.send({ grantUpdate: { state: 'ended', grantId: 'sha256-x', code: 'grant_expired' } });
	expect(await ended).toEqual([{ grantId: 'sha256-x', code: 'grant_expired' }]);
});

it('signs exactly what the site will read', async () => {
	const { fake, client } = await connected();
	fake.on.SendMessage = ({ channelId }) =>
		message({ channelId, senderId: INES, viaBot: 'did:syr:bot' });
	fake.on.ListMessages = () => ({ items: [] });
	fake.on.UpdateThread = () => ({
		id: 'channel:t',
		name: 'x',
		activeUntil: '2027-01-01T00:00:00Z'
	});
	const grant = given();
	const ines = client.as(grant);
	const attachment = {
		url: 'https://x/y.png',
		filename: 'y.png',
		mimeType: 'image/png',
		size: 9,
		width: 3
	};
	const sent = await ines.channels.send('channel:general', {
		content: 'Ada won',
		replyTo: 'message:1',
		attachments: [attachment]
	});
	expect(sent.viaBot).toBe('did:syr:bot');

	const { action, salt } = signed(fake, 'SendMessage')!;
	expect(isSignedBy(action, signerOf(grant.key).key)).toBe(true);
	expect(action).toMatchObject({
		did: INES,
		grant: grant.id,
		site: SITE,
		action: 'messages.send',
		target: { server: 'server:1', channel: 'channel:general' }
	});
	const { mimeType: mime_type, ...rest } = attachment;
	const body = messageBody({
		content: 'Ada won',
		reply_to: ['message:1'],
		attachments: [{ ...rest, mime_type }]
	});
	expect(action.body_hash).toBe(hashBody(body, salt!));
	// The form that the site asks for, apart from the short DIDs in this test.
	const { error } = SignedCallSchema.safeParse({ action, salt });
	expect(error?.issues.map((i) => i.path.join('.')) ?? []).toEqual(['action.did']);

	await ines.channels.send('channel:dm', 'hi');
	expect(signed(fake, 'SendMessage')!.action).toMatchObject({
		action: 'dms.send',
		target: { channel: 'channel:dm' }
	});
	await ines.channels.fetchMessages('channel:general', { limit: 5 });
	const list = signed(fake, 'ListMessages')!;
	expect(list.action.body_hash).toBe(hashBody({ kind: 'list', limit: '5' }, list.salt!));
	await ines.channels.editThread({ id: 'channel:t', serverId: 'server:1' }, { archived: true });
	expect(signed(fake, 'UpdateThread')!.action.target).toEqual({
		server: 'server:1',
		channel: 'channel:t'
	});
});

it('has the code of the specification on errors', async () => {
	const { fake, client } = await connected();
	fake.on.KickMember = () => {
		throw new Refusal(status.PERMISSION_DENIED, 'Ended', undefined, undefined, 'grant_revoked');
	};
	const error = await client
		.as(given())
		.servers.kick('server:1', 'did:syr:x')
		.catch((e: unknown) => e);
	expect(error).toBeInstanceOf(GrantError);
	expect(error).toMatchObject({
		grantCode: 'grant_revoked',
		code: 'forbidden',
		call: 'KickMember'
	});
});

it('signs what it does as itself, and goes on without a signature if it has no key', async () => {
	const { fake, client } = await connected({ key: newBotKey() });
	const kept = site(fake);
	fake.on.SendMessage = ({ channelId }) => message({ channelId, senderId: 'did:syr:bot' });
	const channel = client.channels.cache.get('channel:general')!;
	await channel.send('hi');
	expect(signed(fake, 'SendMessage')!.action).toMatchObject({ did: 'did:syr:bot', grant: OWN });

	// Its creator replaced the key.
	kept.key = 'z6MkOther';
	const ended = next(client, 'grantEnded');
	fake.send({ grantUpdate: { state: 'ended', grantId: OWN, code: 'grant_revoked' } });
	await ended;
	await channel.send('hi');
	expect(signed(fake, 'SendMessage')).toBeUndefined();
	await expect(client.requestGrant({ person: INES })).rejects.toMatchObject({ code: 'bad_key' });
});

it('tells which bot a reaction came through', async () => {
	const { fake, client } = await connected();
	const added = next(client, 'messageReactionAdd');
	fake.send({
		viaBot: 'did:syr:other',
		reactionAdd: { channelId: 'channel:general', messageId: 'message:1', userId: INES, value: '👍' }
	});
	expect((await added)[0].viaBot).toBe('did:syr:other');
});

it('does it without a signature if its own did not fit, but never for someone else', async () => {
	const { fake, client } = await connected({ key: newBotKey() });
	site(fake);
	const channel = client.channels.cache.get('channel:general')!;
	fake.on.SendMessage = () => {
		if (fake.calls.at(-1)!.action) {
			throw new Refusal(status.PERMISSION_DENIED, 'No', undefined, undefined, 'action_invalid');
		}
		return message({ content: 'hi' });
	};
	await channel.send('hi');
	expect(fake.asked('SendMessage')).toHaveLength(2);
	const acting = client.as(given());
	await expect(
		acting.channels.send({ id: 'channel:general', serverId: 'server:1' }, 'hi')
	).rejects.toBeInstanceOf(GrantError);
	expect(fake.asked('SendMessage')).toHaveLength(3);
});

it('signs again once its key could be looked up after all', async () => {
	const usual = TIMING.keyAgainMs;
	TIMING.keyAgainMs = 20;
	const { fake, client } = await connected({ key: newBotKey() });
	site(fake);
	const known = fake.on.GetKey!;
	fake.on.SendMessage = () => message();
	fake.on.GetKey = () => {
		throw new Refusal(status.INTERNAL, 'Restarting');
	};
	const general = client.channels.cache.get('channel:general')!;
	await general.send('one');
	fake.on.GetKey = known;
	await new Promise((done) => setTimeout(done, 100));
	await general.send('two');
	const sent = fake.calls.filter(({ method }) => method === 'SendMessage');
	expect(sent.map(({ action }) => !!action)).toEqual([false, true]);
	TIMING.keyAgainMs = usual;
});
