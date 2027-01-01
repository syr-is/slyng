import { expect, test } from '@playwright/test';
import { API_URL } from '../lib/env';
import { makeServer, openDm, request, say, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';
import { confirmPassword, row, send } from '../lib/ui';

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const enc = encodeURIComponent;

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

test('a bot is made in the portal, joins a server and answers messages', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const { lounge } = space.channels;

	const page = await maren.open(browser, '/settings');
	await page.getByRole('button', { name: 'Bots', exact: true }).click();
	await page.getByRole('link', { name: 'Open the developer portal' }).click();
	await page.getByRole('button', { name: 'New bot' }).click();
	await page.getByLabel('Name', { exact: true }).fill('Pinger');
	await page.getByLabel('Username').fill(`pinger_${Date.now().toString(36)}`);
	await page.getByRole('button', { name: 'Create bot' }).click();
	const token = (await page.getByTestId('codes').innerText()).trim();
	await page.screenshot({ path: test.info().outputPath('token.png') });
	await page.getByRole('checkbox').last().check();
	await page.getByRole('button', { name: 'Continue' }).click();
	await expect(page.getByRole('heading', { name: 'Quick start' })).toBeVisible();
	await expect(
		page.getByText(`new Client({ url: '${new URL(page.url()).origin}' })`)
	).toBeVisible();
	await page.screenshot({ path: test.info().outputPath('start.png') });
	await page.getByRole('button', { name: 'Servers', exact: true }).click();
	await expect(page.getByText('Not in a server yet')).toBeVisible();
	await page.getByRole('link', { name: 'Add to a server' }).click();
	await page.getByRole('button', { name: 'Add bot' }).click();
	await expect(page.getByText('Pinger is now in Tuesday Repair Club.')).toBeVisible();
	const [bot] = await maren.ok('GET', '/bots');
	expect(bot.server_count).toBe(1);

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

	// Revoking its token cuts it off, and leaves the other one alone.
	const { token: second } = await maren.ok('POST', `/bots/${enc(bot.did)}/tokens`, {
		name: 'Laptop',
		...maren.sure
	});
	await page.goto(`/developers/${enc(bot.did)}?tab=tokens`);
	await expect(page.getByText(/Last used/)).toBeVisible();
	await expect(page.getByText(/Never used/)).toBeVisible();
	await page.screenshot({ path: test.info().outputPath('tokens.png') });
	await page.getByRole('button', { name: 'Revoke First token' }).click();
	await page.getByRole('button', { name: 'Revoke token' }).click();
	expect(await closed).toBe(4001);
	await expect(page.getByText('First token')).toHaveCount(0);
	expect((await asBot(token, 'GET', '/servers/@me')).status).toBe(403);
	expect((await asBot(second, 'GET', '/servers/@me')).status).toBe(200);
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

	await maren.ok('DELETE', `/bots/${encodeURIComponent(bot.did)}`, maren.sure);
	expect((await asBot(token, 'GET', '/servers/@me')).status).toBe(403);
	const members = await maren.ok('GET', `/servers/${space.id}/members`);
	expect(members.map((m: { user_id: string }) => m.user_id)).not.toContain(bot.did);
});

test('tokens: five at most, shown once, and only for the owner', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const { bot } = await makeBot(maren);
	const { bot: other } = await makeBot(teo);
	const path = `/bots/${enc(bot.did)}/tokens`;
	const make = (name: string) => maren.call('POST', path, { name, ...maren.sure });
	for (const name of ['Two', 'Three', 'Four', 'Five']) expect((await make(name)).status).toBe(201);
	expect((await make('Six')).status).toBe(409);
	expect((await make(' ')).status).toBe(400);
	// A session alone isn't enough, as somebody may have stolen it.
	for (const more of [{}, { confirm: { password: 'wrong' } }]) {
		expect(await maren.call('POST', path, { name: 'Mine', ...more })).toMatchObject({
			status: 403,
			body: { code: 'password_required' }
		});
	}

	const listed = await maren.ok('GET', path);
	expect(listed).toHaveLength(5);
	expect(Object.keys(listed[0]).sort()).toEqual([
		'created_at',
		'id',
		'last_used_at',
		'made_by',
		'name'
	]);
	const theirs = `/bots/${enc(other.did)}/tokens/${enc(listed[0].id)}`;
	expect((await teo.call('DELETE', theirs)).status).toBe(404);
	for (const [method, where] of [
		['GET', path],
		['POST', path],
		['DELETE', `${path}/${enc(listed[0].id)}`],
		['GET', `/bots/${enc(bot.did)}/commands`],
		['GET', `/bots/${enc(bot.did)}/servers`],
		['PATCH', `/bots/${enc(bot.did)}`]
	]) {
		const body = method === 'GET' ? undefined : { name: 'Mine' };
		expect((await teo.call(method, where, body)).status, `${method} ${where}`).toBe(404);
	}
	await maren.ok('DELETE', `${path}/${enc(listed[0].id)}`);
	expect(await maren.ok('GET', path)).toHaveLength(4);
});

test('a public bot is added with only what its installer allows and has', async ({ browser }) => {
	const [maren, teo, wick] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Wick')]);
	const space = await makeServer(teo, [wick]);
	const { bot, token } = await makeBot(maren);
	const install = `/bots/${enc(bot.did)}/install`;
	const servers = `/servers/${space.id}`;

	// Manage messages, kick members and manage server.
	const asks = (4n | (1n << 24n) | (1n << 22n)).toString();
	expect((await teo.call('GET', install)).status).toBe(404);
	expect((await teo.call('POST', `${servers}/bots`, { did: bot.did })).status).toBe(404);
	const edit = (body: unknown) => maren.call('PATCH', `/bots/${enc(bot.did)}`, body);
	expect((await edit({ install_permissions: (1n << 40n).toString() })).status).toBe(400);
	expect((await edit({ install_permissions: 'all' })).status).toBe(400);
	expect((await edit({ is_public: true, install_permissions: asks })).status).toBe(200);
	expect((await wick.ok('GET', install)).servers).toEqual([]);

	// Wick manages the server and nothing else, so that's all a bot can get from them.
	const role = await teo.ok('POST', `${servers}/roles`, {
		name: 'Helpers',
		permissions: (1n << 22n).toString()
	});
	await teo.ok('POST', `${servers}/members/${enc(wick.did)}/roles/${role.id}`);
	const tooMuch = { did: bot.did, permissions: asks };
	expect((await wick.call('POST', `${servers}/bots`, tooMuch)).status).toBe(403);
	expect((await teo.ok('GET', `${servers}/members`)).length).toBe(2);

	const page = await wick.open(browser, install, phone);
	await expect(page.getByRole('heading', { name: 'Helper' })).toBeVisible();
	const toggle = (name: string) => page.getByRole('switch', { name });
	await expect(toggle('Manage the server')).toBeChecked();
	await expect(toggle('Kick members')).toBeDisabled();
	await expect(toggle('Kick members')).not.toBeChecked();
	await page.screenshot({ path: test.info().outputPath('install-phone.png'), fullPage: true });
	await page.getByRole('button', { name: 'Add bot' }).tap();
	await expect(page.getByText('Helper is now in Tuesday Repair Club.')).toBeVisible();

	const find = async () => {
		const roles = await teo.ok('GET', `${servers}/roles`);
		return roles.filter((r: { name: string }) => r.name === 'Helper');
	};
	const [made] = await find();
	expect(made.permissions_allow).toBe((1n << 22n).toString());
	const helpers = (await teo.ok('GET', `${servers}/roles`)).find(
		(r: { id: string }) => r.id === role.id
	);
	expect(made.position).toBeLessThan(helpers.position);
	const log = await teo.ok('GET', `${servers}/audit-log?limit=20`);
	const actions = log.items.filter((e: { actor_id: string }) => e.actor_id === wick.did);
	expect(actions.map((e: { action: string }) => e.action).sort()).toEqual([
		'bot_add',
		'member_role_add',
		'role_create'
	]);

	// A bot that manages a server still can't bring in others.
	const { bot: friend } = await makeBot(maren, `friend_${Date.now().toString(36)}`);
	await maren.ok('PATCH', `/bots/${enc(friend.did)}`, { is_public: true });
	const byBot = await asBot(token, 'POST', `${servers}/bots`, { did: friend.did });
	expect(byBot.status).toBe(403);

	// Its owner isn't on that server, and can still take it out.
	const leave = `/bots/${enc(bot.did)}${servers}`;
	expect((await teo.call('DELETE', leave)).status).toBe(404);
	await maren.ok('DELETE', leave);
	expect((await maren.call('DELETE', leave)).status).toBe(404);
	expect((await asBot(token, 'GET', servers)).status).toBe(403);

	// The owner of the server switches one off, and then all of them: no role.
	const owners = await teo.open(browser, install);
	await owners.getByRole('switch', { name: 'Kick members' }).uncheck();
	await owners.screenshot({ path: test.info().outputPath('install.png') });
	await owners.getByRole('button', { name: 'Add bot' }).click();
	await expect(owners.getByText(/is now in/)).toBeVisible();
	expect((await find()).map((r: { permissions_allow: string }) => r.permissions_allow)).toContain(
		(4n | (1n << 22n)).toString()
	);
	await maren.ok('DELETE', leave);
	const before = (await find()).length;
	await teo.ok('POST', `${servers}/bots`, { did: bot.did, permissions: '0' });
	expect(await find()).toHaveLength(before);
});

test('someone without a role cannot give a bot one', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const roles = await maren.ok('GET', `/servers/${space.id}/roles`);
	const everyone = roles.find((r: { is_default: boolean }) => r.is_default);
	await maren.ok('PATCH', `/roles/${everyone.id}`, {
		permissions_allow: ((1n << 22n) | 3n).toString()
	});
	const { bot } = await makeBot(teo);
	const add = (permissions?: string) =>
		teo.call('POST', `/servers/${space.id}/bots`, { did: bot.did, permissions });
	expect((await add('1')).status).toBe(403);
	expect((await add()).status).toBe(201);
});

test('the whole portal works on a phone', async ({ browser }) => {
	const maren = await signUp('Maren');
	const space = await makeServer(maren);
	const { bot } = await makeBot(maren);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	const command = `bot_did = '${bot.did}', options = [], direct_messages = true, created_at = time::now()`;
	await sql(
		`CREATE bot_command SET name = 'play', description = 'Play a channel', ${command};
		 CREATE bot_command SET name = 'stop', description = 'Stop it', server_id = ${space.id}, ${command};`
	);

	const page = await maren.open(browser, '/developers', phone);
	await page.getByRole('link', { name: /Helper/ }).tap();
	const shot = async (name: string) => {
		const wide = await page.evaluate(() => document.documentElement.scrollWidth);
		expect(wide, name).toBeLessThanOrEqual(390);
		await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
	};
	const open = async (section: string) => {
		const nav = page.getByRole('navigation', { name: 'Helper' });
		await expect(async () => {
			await page.getByRole('button', { name: 'All settings' }).tap({ timeout: 1000 });
			await expect(nav).toBeInViewport({ timeout: 1000 });
		}).toPass();
		await nav.getByRole('button', { name: section, exact: true }).tap();
		await expect(nav).not.toBeInViewport();
		await expect(page.getByRole('heading', { name: section, level: 1 })).toBeVisible();
		await page.waitForTimeout(400);
	};

	await page.getByLabel('Name', { exact: true }).fill('Projector');
	await page.getByLabel('Description').fill('Plays films on Fridays.');
	await page.getByRole('button', { name: 'Save' }).tap();
	await expect
		.poll(async () => (await maren.ok('GET', '/bots'))[0].description)
		.toBe('Plays films on Fridays.');
	const profile = await maren.ok('GET', `/public/profile/${enc(bot.did)}`);
	expect(profile.data).toMatchObject({ display_name: 'Projector', bio: 'Plays films on Fridays.' });
	await maren.ok('PATCH', `/bots/${enc(bot.did)}`, { display_name: 'Helper' });
	await expect(page.getByRole('banner').getByText('Helper')).toBeVisible();
	await shot('profile');

	await open('Tokens');
	await page.getByLabel('New token').fill('Kitchen');
	await page.getByRole('button', { name: 'Create token' }).tap();
	await confirmPassword(page, maren.password);
	await expect(page.getByTestId('codes')).toBeVisible();
	await shot('token-made');
	await page.getByRole('checkbox').last().check();
	await page.getByRole('button', { name: 'Continue' }).tap();
	await expect(page.getByText('Kitchen')).toBeVisible();
	await shot('tokens');

	await open('Commands');
	await expect(page.getByText('/play')).toBeVisible();
	await expect(page.getByText('Everywhere')).toBeVisible();
	await expect(page.getByRole('cell', { name: 'Tuesday Repair Club' })).toBeVisible();
	await shot('commands');

	await open('Install');
	await page.getByRole('switch', { name: /^Public/ }).tap();
	await expect(page.getByText(/Anyone with the link/)).toBeVisible();
	await page.getByRole('switch', { name: 'Send messages' }).tap();
	await page.getByRole('button', { name: 'Save permissions' }).tap();
	await expect
		.poll(async () => (await maren.ok('GET', '/bots'))[0])
		.toMatchObject({ is_public: true, install_permissions: '1' });
	await page.getByRole('heading', { name: 'Install', level: 1 }).scrollIntoViewIfNeeded();
	await shot('install');

	await open('Servers');
	await page.getByRole('button', { name: 'Remove from Tuesday Repair Club' }).tap();
	await page.getByRole('button', { name: 'Remove', exact: true }).tap();
	await expect(page.getByText('Not in a server yet')).toBeVisible();
	await shot('servers');

	await open('Quick start');
	await shot('start');
	await open('Profile');
	await page.getByRole('button', { name: 'Delete bot' }).tap();
	await page.getByRole('button', { name: 'Delete', exact: true }).tap();
	await confirmPassword(page, maren.password);
	await expect(page.getByText('You have no bots.')).toBeVisible();
});

test('an install link survives signing in', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	await makeServer(teo);
	const { bot } = await makeBot(maren);
	await maren.ok('PATCH', `/bots/${enc(bot.did)}`, { is_public: true });
	const page = await (await browser.newContext()).newPage();
	await page.goto(`/bots/${bot.did}/install`);
	await page.waitForURL(/\/login\?redirect=/);
	await page.getByRole('button', { name: 'Local account' }).click();
	await page.getByLabel('Username').fill(teo.username);
	await page.getByLabel('Password').fill(teo.password);
	await page.getByRole('button', { name: 'Sign in', exact: true }).last().click();
	await expect(page.getByRole('heading', { name: 'Helper' })).toBeVisible();
	await page.getByRole('button', { name: 'Add bot' }).click();
	await expect(page.getByText('Helper is now in Tuesday Repair Club.')).toBeVisible();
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
