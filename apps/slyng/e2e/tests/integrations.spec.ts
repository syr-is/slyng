import { expect, test } from '@playwright/test';
import { API_URL } from '../lib/env';
import { makeServer, openDm, request, say, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';
import { row, send } from '../lib/ui';

/** Call the API as a bot does. */
async function asBot(token: string, method: string, path: string, body?: unknown) {
	const res = await fetch(`${API_URL}/api${path}`, {
		method,
		headers: { authorization: `Bot ${token}`, 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	return { status: res.status, body: await res.json().catch(() => null) };
}

const makeBot = (owner: Person, username = `helper_${Date.now().toString(36)}`) =>
	owner.ok('POST', '/bots', { username, display_name: 'Helper' });

test('a bot is made in settings, joins a server and answers messages', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const { lounge } = space.channels;

	const page = await maren.open(browser, '/settings');
	await page.getByRole('button', { name: 'Bots', exact: true }).click();
	await page.getByRole('button', { name: 'New bot' }).click();
	await page.getByLabel('Name', { exact: true }).fill('Pinger');
	await page.getByLabel('Username').fill(`pinger_${Date.now().toString(36)}`);
	await page.getByRole('button', { name: 'Create bot' }).click();
	const token = (await page.getByTestId('codes').innerText()).trim();
	await page.screenshot({ path: test.info().outputPath('token.png') });
	await page.getByRole('checkbox').last().check();
	await page.getByRole('button', { name: 'Continue' }).click();
	await expect(page.getByText('Not in a server yet')).toBeVisible();
	await page.getByRole('button', { name: 'Options for Pinger' }).click();
	await page.getByRole('menuitem', { name: 'Add to server' }).click();
	await page.getByRole('menuitem', { name: 'Tuesday Repair Club' }).click();
	await expect(page.getByText(/· Tuesday Repair Club/)).toBeVisible();
	await page.screenshot({ path: test.info().outputPath('bots.png') });

	// The program from the README.
	const ws = new WebSocket(`${API_URL.replace('http', 'ws')}/ws`);
	const emit = (op: number, d: unknown) =>
		ws.send(JSON.stringify({ event: 'message', data: { op, d } }));
	const closed = new Promise<number>((done) => (ws.onclose = (e) => done(e.code)));
	await new Promise<void>((subscribed) => {
		ws.onopen = () => emit(1, { token: `Bot ${token}` });
		ws.onmessage = async ({ data }) => {
			const { op, d } = JSON.parse(String(data));
			if (op === 10) {
				const [server] = (await asBot(token, 'GET', '/servers/@me')).body;
				const channels = (await asBot(token, 'GET', `/servers/${server.id}/channels`)).body;
				emit(3, { channel_ids: channels.map((c: { id: string }) => c.id) });
				subscribed();
			}
			if (op === 20 && d.content === '!ping') {
				await asBot(token, 'POST', `/channels/${d.channel_id}/messages`, { content: 'pong' });
			}
		};
	});

	const theirs = await teo.open(browser, space.url('lounge'));
	await send(theirs, '!ping');
	await expect(row(theirs, 'pong')).toContainText('Pinger');
	await expect(row(theirs, 'pong').getByText('Bot', { exact: true })).toBeVisible();
	await expect(theirs.getByText('Bot', { exact: true })).toHaveCount(2);
	await theirs.screenshot({ path: test.info().outputPath('pong.png') });

	// A new token cuts off the old one.
	const [bot] = await maren.ok('GET', '/bots');
	await maren.ok('POST', `/bots/${encodeURIComponent(bot.did)}/token`);
	expect(await closed).toBe(4001);
	expect((await asBot(token, 'GET', '/servers/@me')).status).toBe(403);
	expect((await maren.call('GET', `/channels/${lounge}/messages`)).body).toHaveLength(2);
});

test('a bot is held to its roles, and to servers', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const other = await makeServer(teo);
	const { lounge } = space.channels;
	const { bot, token } = await makeBot(maren);
	const add = (who: Person, server: string) =>
		who.call('POST', `/servers/${server}/bots`, { did: bot.did });

	expect((await asBot(token, 'GET', `/servers/${space.id}`)).status).toBe(403);
	expect((await add(teo, space.id)).status).toBe(403);
	expect((await add(teo, other.id)).status).toBe(404);
	expect((await add(maren, other.id)).status).toBe(403);
	expect((await add(maren, space.id)).status).toBe(201);
	expect((await add(maren, space.id)).status).toBe(409);

	const message = await say(teo, lounge, 'Leave this alone');
	const remove = () => asBot(token, 'DELETE', `/channels/${lounge}/messages/${message.id}`);
	expect((await remove()).status).toBeGreaterThanOrEqual(400);
	const role = await maren.ok('POST', `/servers/${space.id}/roles`, {
		name: 'Cleaner',
		permissions: '4'
	});
	const member = `/servers/${space.id}/members/${encodeURIComponent(bot.did)}`;
	await maren.ok('POST', `${member}/roles/${role.id}`);
	expect((await remove()).status).toBeLessThan(300);
	expect((await asBot(token, 'PATCH', `/servers/${space.id}`, { name: 'Mine' })).status).toBe(403);

	for (const [method, path, body] of [
		['GET', '/users/@me/channels'],
		['POST', '/users/@me/friends', { user_id: teo.did }],
		['POST', '/servers', { name: 'Bot land' }],
		['GET', '/bots'],
		['POST', '/groups', { user_ids: [teo.did] }],
		['GET', '/notifications'],
		['PATCH', '/user/profile', { display_name: 'Someone else' }]
	] as [string, string, unknown?][]) {
		expect((await asBot(token, method, path, body)).status, `${method} ${path}`).toBe(403);
	}
	// They share a server, so it may write to Teo.
	const opened = await asBot(token, 'POST', '/users/@me/channels', { recipient_id: teo.did });
	expect(opened.status).toBe(201);
	const login = { username: bot.username, password: 'Aa1aaaaaaaaaaaa' };
	expect((await request('POST', '/auth/local/login', login)).status).toBe(401);

	await maren.ok('DELETE', `/bots/${encodeURIComponent(bot.did)}`);
	expect((await asBot(token, 'GET', '/servers/@me')).status).toBe(403);
	const members = await maren.ok('GET', `/servers/${space.id}/members`);
	expect(members.map((m: { user_id: string }) => m.user_id)).not.toContain(bot.did);
});

test('deleting an account deletes its bots', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const { bot, token } = await makeBot(maren);
	expect((await asBot(token, 'GET', '/servers/@me')).status).toBe(200);
	await maren.ok('POST', '/account/deletion', { password: maren.password, delete_messages: false });
	expect((await asBot(token, 'GET', '/servers/@me')).status).toBe(403);
	const [rows] = await sql(
		`SELECT * FROM bot WHERE did = '${bot.did}' OR owner_id = '${maren.did}'`
	);
	expect(rows).toEqual([]);
	expect((await teo.call('GET', `/public/profile/${encodeURIComponent(bot.did)}`)).status).toBe(
		404
	);
});

test('a webhook posts to its channel until its address is replaced', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo], [{ name: 'builds' }, { name: 'alerts' }]);
	const theirs = await teo.open(browser, space.url('builds'));

	const page = await maren.open(browser, `/channels/${space.id}/settings`);
	await page.getByRole('button', { name: 'Webhooks', exact: true }).click();
	await page.getByRole('button', { name: 'New webhook' }).click();
	await page.getByLabel('Name', { exact: true }).fill('Build server');
	await page.getByLabel('Channel', { exact: true }).selectOption({ label: '#builds' });
	await page.getByRole('button', { name: 'Create webhook' }).click();
	const url = (await page.getByTestId('codes').innerText()).trim();
	await page.getByRole('checkbox').last().check();
	await page.getByRole('button', { name: 'Continue' }).click();
	await expect(page.getByText('Posts in #builds')).toBeVisible();
	await page.screenshot({ path: test.info().outputPath('webhooks.png') });

	const post = async (address: string, body: unknown = { content: 'Build 212 passed' }) => {
		// The address is the public one; the tests reach the API directly.
		const res = await fetch(API_URL + new URL(address).pathname, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		return res.status;
	};
	expect(await post(url)).toBe(201);
	expect(await post(`${url}x`)).toBe(404);
	expect(await post(url, { content: ' ' })).toBe(400);
	const posted = row(theirs, 'Build 212 passed');
	await expect(posted).toContainText('Build server');
	await expect(posted.getByText('Webhook', { exact: true })).toBeVisible();
	await theirs.screenshot({ path: test.info().outputPath('posted.png') });

	// Renamed, and the message already there follows.
	const [hook] = await maren.ok('GET', `/servers/${space.id}/webhooks`);
	expect(hook).not.toHaveProperty('token_hash');
	const base = `/servers/${space.id}/webhooks/${hook.id}`;
	await maren.ok('PATCH', base, { name: 'CI', channel_id: space.channels.alerts });
	await expect(posted).toContainText('CI');
	await expect(page.getByText('Posts in #alerts')).toBeVisible();
	expect((await teo.call('GET', `/servers/${space.id}/webhooks`)).status).toBe(403);
	expect((await teo.call('PATCH', base, { name: 'Hi' })).status).toBe(403);

	// Moderators can clear what it says, and slow mode is for people.
	await maren.ok('PATCH', `/channels/${space.channels.alerts}`, { slow_mode_seconds: 60 });
	expect(await post(url, { content: 'One' })).toBe(201);
	expect(await post(url, { content: 'Two' })).toBe(201);
	const [last] = (await maren.ok('GET', `/channels/${space.channels.alerts}/messages`)).slice(-1);
	await maren.ok('DELETE', `/channels/${space.channels.alerts}/messages/${last.id}`);

	const { url: fresh } = await maren.ok('POST', `${base}/url`);
	expect(await post(url)).toBe(404);
	expect(await post(fresh)).toBe(201);
	await maren.ok('DELETE', base);
	expect(await post(fresh)).toBe(404);
	await theirs.reload();
	await expect(posted).toContainText('CI');
});

test('webhooks stay inside their server', async () => {
	const [maren, wick] = await Promise.all([signUp('Maren'), signUp('Wick')]);
	const theirs = await makeServer(maren);
	const mine = await makeServer(wick);
	const make = (who: Person, server: string, channel_id: string) =>
		who.call('POST', `/servers/${server}/webhooks`, { name: 'Hook', channel_id });
	expect((await make(wick, mine.id, theirs.channels.lounge)).status).toBe(400);
	const { webhook } = (await make(maren, theirs.id, theirs.channels.lounge)).body;
	const path = `/servers/${mine.id}/webhooks/${webhook.id}`;
	expect((await wick.call('PATCH', path, { name: 'Taken' })).status).toBe(404);
	expect((await wick.call('POST', `${path}/url`)).status).toBe(404);
	expect((await wick.call('GET', `/webhooks/${webhook.id}/profile`)).status).toBe(404);
	const dm = await openDm(wick, maren);
	expect((await make(wick, mine.id, dm)).status).toBe(400);
});
