import { expect, test } from '@playwright/test';
import { API_URL } from '../lib/env';
import { GrpcBot } from '../lib/bot';
import { CALL_KEYS } from '../lib/call';
import { looks, shots } from '../lib/looks';
import { makeServer, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';
import { makeExport, openZip, saveExport } from '../lib/transfers';
import { confirmPassword } from '../lib/ui';

const enc = encodeURIComponent;
const at = (did: string, more = '') => `/bots/${enc(did)}${more}`;

/** As a program, with the token of a bot. */
async function asBot(token: string, method: string, path: string, body?: unknown) {
	const res = await fetch(`${API_URL}/api${path}`, {
		method,
		headers: { authorization: `Bot ${token}`, 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	return { status: res.status, body: await res.json().catch(() => null) };
}
async function makeBot(owner: Person) {
	const { bot, token } = await owner.ok('POST', '/bots', {
		username: `score_${crypto.randomUUID().slice(0, 8)}`,
		display_name: 'Scorekeeper'
	});
	return { did: bot.did as string, token: token as string };
}
async function makeSandbox(owner: Person, production: string, name = 'Staging') {
	const { did } = await owner.ok('POST', at(production, '/sandboxes'), { name });
	const { token } = await owner.ok('POST', at(did, '/tokens'), { name: 'Laptop' });
	return { did: did as string, token: token as string };
}
const invite = async (owner: Person, server: string) =>
	(await owner.ok('POST', `/servers/${server}/invites`, {})).code as string;
async function accept(who: Person) {
	const [invitation] = await who.ok('GET', '/bot-invitations');
	await who.ok('POST', `/bot-invitations/${enc(invitation.id)}/accept`);
}

test('someone makes a sandbox and a test server, and asks a tester', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const { did } = await makeBot(maren);
	const page = await maren.open(browser, `/developers/${enc(did)}`);
	await shots(page, 'production');

	await page.getByRole('button', { name: 'Showing Production. Switch' }).click();
	await page.getByRole('menuitem', { name: 'New sandbox' }).click();
	await page.getByLabel('Name', { exact: true }).last().fill('Staging');
	await looks(page, 'new-sandbox');
	await page.getByRole('button', { name: 'Make sandbox' }).click();
	await expect(page.getByRole('heading', { name: 'Sandbox', exact: true })).toBeVisible();

	// One click, and the bot is in it.
	await page.getByRole('button', { name: 'Make a test server' }).click();
	await expect(page.getByRole('link', { name: 'Open', exact: true })).toBeVisible();
	const his = await teo.open(browser, '/developers');
	await page.getByLabel('Username').fill(teo.username);
	await page.getByRole('button', { name: 'Ask to test' }).click();
	await expect(page.getByText('Asked, no answer yet')).toBeVisible();
	const invitations = his.getByRole('region', { name: 'Invitations' });
	await expect(invitations).toContainText('Maren asks you to test Scorekeeper (Staging)');
	await shots(his, 'asked-to-test');
	await invitations.getByRole('button', { name: 'Accept' }).click();
	await expect(page.getByText('Tester', { exact: true })).toBeVisible();
	// A tester can use it, and sees none of its pages.
	await expect(his.getByText('You have no bots.')).toBeVisible();
	await shots(page, 'sandbox');

	await page.getByRole('button', { name: 'Showing Staging. Switch' }).click();
	await looks(page, 'switcher');
	await page.getByRole('menuitem', { name: 'Production' }).click();
	await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();

	// Writing in the test server, where the badge says what it is.
	const [{ did: sandbox }] = (await maren.ok('GET', at(did))).sandboxes;
	const [server] = await maren.ok('GET', at(sandbox, '/test-servers'));
	const { token } = await maren.ok('POST', at(sandbox, '/tokens'), { name: 'Laptop' });
	const [channel] = (await maren.ok('GET', `/servers/${server.id}/channels`)).filter(
		(c: { type: string }) => c.type === 'text'
	);
	const post = (token: string, channelId: string) =>
		asBot(token, 'POST', `/channels/${channelId}/messages`, { content: 'Two all' });
	expect((await post(token, channel.id)).status).toBe(201);
	await page.goto(`/channels/${server.id}/${channel.id}`);
	await expect(page.getByText('Sandbox: Staging').first()).toBeVisible();
	await expect(page.getByText('Test server', { exact: true })).toBeVisible();
	await shots(page, 'test-server');

	// Clearing it empties the page that is open.
	await page.reload();
	await expect(async () => {
		// Live, so the page is listening by now.
		const live = `Goal ${Date.now()}`;
		await asBot(token, 'POST', `/channels/${channel.id}/messages`, { content: live });
		await expect(page.getByText(live)).toBeVisible({ timeout: 1500 });
	}).toPass();
	await expect(page.getByText('Two all')).toBeVisible();
	await maren.ok('POST', at(sandbox, `/test-servers/${enc(server.id)}/reset`));
	await expect(page.getByText(/Two all|Goal/)).toHaveCount(0);

	// A tester who is removed leaves the test server.
	await teo.ok('POST', `/invites/${await invite(maren, server.id)}`, {});
	expect((await teo.call('GET', `/servers/${server.id}`)).status).toBe(200);
	await maren.ok('DELETE', at(sandbox, `/testers/${enc(teo.did)}`));
	expect((await teo.call('GET', `/servers/${server.id}`)).status).toBe(403);
});

test('a sandbox is out of reach for strangers, and reaches nothing else', async () => {
	const names = ['Maren', 'Teo', 'Ines'];
	const [maren, teo, ines] = await Promise.all(names.map((name) => signUp(name)));
	const live = await makeBot(maren);
	const trial = await makeSandbox(maren, live.did);
	const second = await makeSandbox(maren, live.did, 'Second');
	expect(live.token).toMatch(/^slyng_live_/);
	expect(trial.token).toMatch(/^slyng_sandbox_/);
	expect((await maren.call('POST', at(live.did, '/sandboxes'), { name: 'staging' })).status).toBe(
		409
	);
	const env = (token: string) => asBot(token, 'GET', '/bots/@me/environment');
	expect((await env(live.token)).body).toEqual({ kind: 'production', name: null });
	expect((await env(trial.token)).body).toEqual({ kind: 'sandbox', name: 'Staging' });

	// Only into servers whose owner works on it, and never public.
	const club = await makeServer(ines, [maren, teo]);
	const own = await makeServer(maren, [teo, ines]);
	const add = (who: Person, server: string, did: string) =>
		who.call('POST', `/servers/${server}/bots`, { did, permissions: '0' });
	expect((await add(ines, club.id, trial.did)).status).toBe(404);
	expect((await add(maren, club.id, trial.did)).status).toBe(403);
	expect((await add(maren, own.id, trial.did)).status).toBe(201);
	expect((await add(maren, own.id, live.did)).status).toBe(201);
	expect((await maren.call('PATCH', at(trial.did), { is_public: true })).status).toBe(400);
	expect((await teo.call('GET', at(trial.did, '/install'))).status).toBe(404);

	// Its token acts where it is, and in no other server, whatever the live one is in.
	await ines.ok('PATCH', `/servers/${club.id}`, { name: 'Book club' });
	const say = (token: string, channel: string) =>
		asBot(token, 'POST', `/channels/${channel}/messages`, { content: 'hi' });
	expect((await say(trial.token, own.channels.lounge)).status).toBe(201);
	expect((await say(trial.token, club.channels.lounge)).status).toBe(403);
	const test1 = await maren.ok('POST', at(trial.did, '/test-servers'));
	const [room] = (await maren.ok('GET', `/servers/${test1.id}/channels`)).filter(
		(c: { type: string }) => c.type === 'text'
	);
	expect((await say(trial.token, room.id)).status).toBe(201);
	for (const other of [second.token, live.token]) {
		expect((await say(other, room.id)).status).toBe(403);
	}
	expect((await add(maren, test1.id, live.did)).status).toBe(403);
	expect((await add(maren, test1.id, second.did)).status).toBe(403);
	expect((await asBot(trial.token, 'GET', at(live.did))).status).toBe(403);

	// Commands are there for who makes or tests it, and not for others in the same server.
	const registered = await asBot(trial.token, 'PUT', '/commands', {
		commands: [{ name: 'score', description: 'Shows it' }]
	});
	expect(registered.status).toBeLessThan(300);
	const commands = async (who: Person) =>
		(await who.ok('GET', `/channels/${own.channels.lounge}/commands`)).map(
			(c: { name: string }) => c.name
		);
	expect(await commands(maren)).toEqual(['score']);
	expect(await commands(teo)).toEqual([]);
	const message = (from: Person, to: string) =>
		from.call('POST', '/users/@me/channels', { recipient_id: to });
	expect((await message(teo, trial.did)).status).toBe(403);
	expect((await message(teo, live.did)).status).toBe(201);
	const hello = await asBot(trial.token, 'POST', '/users/@me/channels', { recipient_id: teo.did });
	expect(hello.status).toBe(403);

	// A stranger can't get into the test server with an invite. A tester can.
	const code = await invite(maren, test1.id);
	expect((await teo.call('POST', `/invites/${code}`, {})).status).toBeGreaterThanOrEqual(400);
	expect((await teo.call('GET', `/servers/${test1.id}`)).status).toBe(403);
	await maren.ok('POST', at(trial.did, '/testers'), { username: teo.username });
	expect(await commands(teo)).toEqual([]);
	await accept(teo);
	expect(await commands(teo)).toEqual(['score']);
	await teo.ok('POST', `/invites/${code}`, {});
	const talk = await message(teo, trial.did);
	expect(talk.status).toBe(201);
	const direct = `/channels/${talk.body.id}/messages`;
	const said = await asBot(trial.token, 'POST', direct, { content: 'Ready?' });
	expect(said.status).toBe(201);
	const edit = () =>
		asBot(trial.token, 'PATCH', `${direct}/${said.body.id}`, { content: 'Ready!' });
	expect((await edit()).status).toBe(200);
	// Neither edits nor calls reach someone who doesn't test it anymore.
	await maren.ok('DELETE', at(trial.did, `/testers/${enc(teo.did)}`));
	expect((await edit()).status).toBe(403);
	const call = { channel_id: talk.body.id, ...CALL_KEYS };
	expect((await asBot(trial.token, 'POST', '/voice/token', call)).status).toBe(403);
	await maren.ok('POST', at(trial.did, '/testers'), { username: teo.username });
	await accept(teo);
	await teo.ok('POST', `/invites/${await invite(maren, test1.id)}`, {});
	expect((await teo.call('GET', at(trial.did))).status).toBe(404);

	// Its own computer is fine for a sandbox. (These sites run in development, where the
	// live one may too; the unit tests cover a live site.)
	const dashboard = { name: 'Scores', url: 'http://localhost:3000', surfaces: ['dm'] };
	expect((await maren.call('PATCH', at(trial.did), { dashboard })).status).toBe(200);

	// Past its end nothing signs in as it, and what is signed in is cut off.
	const program = new GrpcBot(trial.did, trial.token);
	await program.connect();
	await program.next('ready');
	const cutOff = new Promise((done) => program.stream.on('end', done).on('error', done));
	const past = new Date(Date.now() - 1000).toISOString();
	await maren.ok('PATCH', at(trial.did, '/sandbox'), { ends_at: past });
	expect((await env(trial.token)).status).toBe(403);
	expect(await commands(teo)).toEqual([]);
	await cutOff;
	program.close();
	const later = new Date(Date.now() + 86_400_000).toISOString();
	await maren.ok('PATCH', at(trial.did, '/sandbox'), { ends_at: later });
	expect((await env(trial.token)).status).toBe(200);

	// Reset keeps how it is set up.
	await maren.ok('POST', at(trial.did, '/reset'));
	expect((await env(trial.token)).status).toBe(200);
	expect(await commands(teo)).toEqual(['score']);

	// One goes without the live one. The live one takes the rest along.
	await maren.ok('DELETE', at(second.did));
	expect((await env(second.token)).status).toBe(403);
	expect((await env(live.token)).status).toBe(200);
	expect((await maren.call('DELETE', at(live.did))).status).toBe(403);
	await maren.ok('DELETE', at(live.did), maren.sure);
	expect((await env(trial.token)).status).toBe(403);
	expect((await maren.call('GET', `/servers/${test1.id}`)).status).toBeGreaterThanOrEqual(400);
	const dids = JSON.stringify([live.did, trial.did, second.did]);
	const left = await sql(
		`SELECT id FROM bot WHERE did IN ${dids}; SELECT id FROM bot_token WHERE bot_did IN ${dids};
		 SELECT id FROM bot_tester WHERE bot_did IN ${dids}; SELECT id FROM bot_command WHERE bot_did IN ${dids};
		 SELECT id FROM server WHERE sandbox_did IN ${dids};`
	);
	expect(left).toEqual([[], [], [], [], []]);
});

test('status of the live bot, and replacing a token while the old one goes on', async ({
	browser
}) => {
	const maren = await signUp('Maren');
	const live = await makeBot(maren);
	const space = await makeServer(maren);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: live.did, permissions: '0' });
	await asBot(live.token, 'PUT', '/commands', {
		commands: [{ name: 'score', description: 'Shows it' }]
	});
	const lounge = space.channels.lounge;
	const [command] = await maren.ok('GET', `/channels/${lounge}/commands`);
	const use = () =>
		maren.call('POST', `/channels/${lounge}/interactions`, {
			type: 'command',
			command_id: command.id,
			options: []
		});
	// Offline: nobody answers.
	expect((await use()).status).toBe(503);
	const program = new GrpcBot(live.did, live.token);
	await program.connect();
	await program.next('ready');
	expect((await use()).status).toBeLessThan(300);

	const page = await maren.open(browser, `/developers/${enc(live.did)}?tab=status`);
	await expect(page.getByText('Connected since')).toBeVisible();
	const fact = (label: string) =>
		page.locator('dl > div').filter({ has: page.getByText(label, { exact: true }) });
	await expect(fact('Commands')).toContainText('2');
	await expect(fact('Servers')).toContainText('1');

	await page.getByRole('button', { name: 'Tokens', exact: true }).click();
	await page.getByRole('button', { name: 'Replace First token' }).click();
	await looks(page, 'replace');
	await page.getByRole('button', { name: 'Replace token' }).click();
	await confirmPassword(page, maren.password);
	const shown = page.getByRole('dialog', { name: 'Token: First token' });
	const fresh = (await shown.getByText(/^slyng_live_/).textContent())?.trim() as string;
	await shown.getByRole('checkbox').check();
	await shown.getByRole('button', { name: 'Continue' }).click();
	await expect(page.getByText('Replaced. Works until')).toBeVisible();
	await shots(page, 'tokens');

	// Both work, until the time of the old one is over. Then also what is connected ends.
	const me = (token: string) => asBot(token, 'GET', '/bots/@me/environment');
	expect((await me(live.token)).status).toBe(200);
	expect((await me(fresh)).status).toBe(200);
	const at1 = at(live.did, '/tokens');
	const [old] = await maren.ok('GET', at1);
	const again = { overlap_hours: 1, ...maren.sure };
	const replace = (id: string) => maren.call('POST', `${at1}/${enc(id)}/replace`, again);
	expect((await replace(old.id)).status).toBe(409);
	const cutOff = new Promise((done) => program.stream.on('end', done).on('error', done));
	// It has the new one already, and is in a call with it.
	const next = new GrpcBot(live.did, fresh);
	await next.connect();
	await next.next('ready');
	next.stream.write({ voice: { channel_id: lounge, in_call: true } });
	const calls = async () => (await maren.ok('GET', at(live.did, '/status'))).calls;
	await expect.poll(calls).toBe(1);
	await sql(`UPDATE ${old.id} SET ends_at = time::now() - 1s`);
	expect((await me(live.token)).status).toBe(403);
	await cutOff;
	program.close();
	expect(await calls()).toBe(1);
	next.close();
	expect((await me(fresh)).status).toBe(200);
	const tokens = await maren.ok('GET', at1);
	expect(tokens).toHaveLength(1);

	// Only one of two at the same moment.
	const both = await Promise.all([replace(tokens[0].id), replace(tokens[0].id)]);
	expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
	const without = await maren.call('POST', `${at1}/${enc(tokens[0].id)}/replace`, {
		overlap_hours: 1
	});
	expect(without.status).toBe(403);

	await page.getByRole('button', { name: 'Status', exact: true }).click();
	await expect(page.getByText('Not connected')).toBeVisible();
	await expect(page.getByText(/Replaced First token/).first()).toBeVisible();
	await shots(page, 'status');
	const kept = (await sql(`SELECT * OMIT id FROM bot_day WHERE bot_did = '${live.did}'`))[0];
	expect(Object.keys(kept[0]).sort()).toEqual(['bot_did', 'commands', 'day', 'errors']);
});

test('an account leaves with its sandboxes, and its export says what it tested', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const live = await makeBot(maren);
	const trial = await makeSandbox(maren, live.did);
	const server = await maren.ok('POST', at(trial.did, '/test-servers'));
	await maren.ok('POST', at(trial.did, '/testers'), { username: teo.username });
	await accept(teo);
	await teo.ok('POST', '/bot-teams', { name: 'Night Owls' });
	await teo.ok('POST', `/invites/${await invite(maren, server.id)}`, {});

	await makeExport(teo);
	const file = test.info().outputPath('export.zip');
	await saveExport(teo, file);
	const said = openZip(file).json('connections.json');
	expect(said.testing).toMatchObject([{ bot_did: trial.did, state: 'accepted' }]);
	expect(said.bot_teams).toMatchObject([{ team: 'Night Owls', role: 'owner' }]);

	// Test servers go too, so they don't hold it up like other servers of one's own.
	await maren.ok('POST', '/account/deletion', { password: maren.password, delete_messages: false });
	expect((await asBot(trial.token, 'GET', '/bots/@me/environment')).status).toBe(403);
	const dids = JSON.stringify([live.did, trial.did]);
	const left = await sql(
		`SELECT id FROM bot WHERE did IN ${dids}; SELECT id FROM bot_tester WHERE bot_did IN ${dids};
		 SELECT id FROM server WHERE sandbox_did IN ${dids}; SELECT id FROM local_account WHERE did IN ${dids};`
	);
	expect(left).toEqual([[], [], [], []]);
	expect(await teo.ok('GET', '/servers/@me')).toEqual([]);
});
