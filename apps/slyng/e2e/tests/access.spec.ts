import { expect, test } from '@playwright/test';
import { CALL_KEY } from '../lib/call';
import { makeServer, openDm, say, signUp } from '../lib/people';

test('a direct message is closed to everyone outside it', async () => {
	const [maren, teo, wick] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Wick')]);
	const dm = await openDm(maren, teo);
	const secret = await say(maren, dm, 'The spare key is under the kettle');

	const attempts: [string, string, unknown?][] = [
		['GET', `/channels/${dm}/messages`],
		['POST', `/channels/${dm}/messages`, { content: 'hello' }],
		['GET', `/channels/${dm}/pins`],
		['POST', `/channels/${dm}/pins`, { message_id: secret.id }],
		['POST', `/channels/${dm}/messages/${secret.id}/reactions`, { kind: 'unicode', value: '🔑' }],
		['POST', '/voice/token', { channel_id: dm, public_key: CALL_KEY }]
	];
	for (const [method, path, body] of attempts) {
		expect((await wick.call(method, path, body)).status, `${method} ${path}`).toBe(403);
	}
	expect((await teo.call('GET', `/channels/${dm}/messages`)).body).toHaveLength(1);
	expect(
		(await teo.call('POST', '/voice/token', { channel_id: dm, public_key: CALL_KEY })).status
	).toBe(201);
});

test('a voice token needs membership and the Connect permission', async () => {
	const [maren, teo, wick] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Wick')]);
	const space = await makeServer(maren, [teo], [{ name: 'Workbench', type: 'voice' }]);
	const body = { channel_id: space.channels.Workbench, public_key: CALL_KEY };

	expect((await wick.call('POST', '/voice/token', body)).status).toBe(403);
	expect((await teo.call('POST', '/voice/token', body)).status).toBe(201);

	const roles = await maren.ok('GET', `/servers/${space.id}/roles`);
	const everyone = roles.find((r: any) => r.is_default);
	await maren.ok('PATCH', `/roles/${everyone.id}`, {
		permissions: (BigInt(everyone.permissions) & ~(1n << 10n)).toString()
	});
	expect((await teo.call('POST', '/voice/token', body)).status).toBe(403);
	expect((await maren.call('POST', '/voice/token', body)).status).toBe(201);
});

test('owning one server gives no power over messages in another', async () => {
	const [maren, wick] = await Promise.all([signUp('Maren'), signUp('Wick')]);
	const theirs = await makeServer(maren);
	const mine = await makeServer(wick);
	const message = await say(maren, theirs.channels.lounge, 'Not yours to touch');
	const base = `/channels/${mine.channels.lounge}`;

	for (const [method, path, body] of [
		['POST', `${base}/pins`, { message_id: message.id }],
		['POST', `${base}/messages/${message.id}/reactions`, { kind: 'unicode', value: '👀' }],
		['POST', `${base}/messages/${message.id}/restore`],
		['DELETE', `${base}/messages/${message.id}/hard`]
	] as [string, string, unknown?][]) {
		expect((await wick.call(method, path, body)).status, `${method} ${path}`).toBe(404);
	}
});

test('nobody can write in a channel they cannot see', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo], [{ name: 'lounge' }, { name: 'open' }]);
	const { lounge } = space.channels;
	const message = await say(teo, lounge, 'Before it went private');
	await maren.ok('PUT', `/servers/${space.id}/overrides`, {
		scope_type: 'channel',
		scope_id: lounge,
		target_type: 'user',
		target_id: teo.did,
		allow: '0',
		deny: '2'
	});

	const base = `/channels/${lounge}/messages`;
	expect((await teo.call('GET', base)).status).toBe(403);
	expect((await teo.call('POST', base, { content: 'Still here' })).status).toBe(403);
	const reaction = { kind: 'unicode', value: '👀' };
	expect((await teo.call('POST', `${base}/${message.id}/reactions`, reaction)).status).toBe(403);
	expect(
		(await teo.call('POST', `/channels/${space.channels.open}/messages`, { content: 'Hi' })).status
	).toBe(201);
});
