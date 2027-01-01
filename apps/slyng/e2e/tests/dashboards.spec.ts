import { Client, type VoiceChannel } from '@slyng/bot';
import { verifyDashboardLaunch } from '@slyng/bot/dashboard';
import { expect, test, type Page } from '@playwright/test';
import { WsOp } from '@slyng/types';
import { around, inside, makeDashboardBot, startDashboard } from '../lib/dashboard';
import { API_URL, BOT_PORT, WEB_URL } from '../lib/env';
import { makeServer, request, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const openButton = (page: Page) => page.getByRole('button', { name: 'Open', exact: true });
const fitsAcross = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('a bot gets a dashboard, and a channel shows it to whoever opens it', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const [site, other] = await Promise.all([startDashboard(), startDashboard()]);
	const { did } = await makeDashboardBot(maren, other.url);
	await maren.ok('PATCH', `/bots/${did}`, { dashboard: null });
	await maren.ok('POST', `/servers/${space.id}/bots`, { did });

	const hers = await maren.open(browser, `/developers/${encodeURIComponent(did)}?tab=dashboard`);
	await hers.getByLabel('Name').fill('Scores');
	await hers.getByLabel('Address').fill('http://scores.example/slyng');
	await hers.getByRole('button', { name: 'Save' }).click();
	await expect(hers.getByText('The address has to start with https://')).toBeVisible();
	await hers.getByLabel('Address').fill(site.url);
	await hers.getByRole('button', { name: 'Save' }).click();
	await expect(hers.getByText('Saved', { exact: true })).toBeVisible();

	const his = await teo.open(browser, space.url('lounge'));
	await expect(his.getByRole('textbox', { name: /^Message / })).toBeVisible();
	await hers.goto(`/channels/${space.id}/settings`);
	await hers.getByRole('button', { name: 'Channels', exact: true }).click();
	await hers.getByRole('button', { name: 'Channel', exact: true }).click();
	const dialog = hers.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Dashboard' }).click();
	await expect(dialog.getByLabel('What it shows')).toHaveValue(did);
	await dialog.getByLabel('Name').fill('standings');
	await dialog.getByRole('button', { name: /^Create/ }).click();

	// It shows up for him without a reload, and asks before it loads anything.
	await his.getByRole('link', { name: 'standings' }).click();
	await expect(his.getByText('They will see your IP address')).toBeVisible();
	await expect(his.getByText(new URL(site.origin).host)).toBeVisible();
	expect(site.requests).toEqual([]);

	await openButton(his).click();
	const page = await inside(his, site.origin);
	await expect(around(his).locator('#domain')).toHaveText(new URL(site.origin).host);
	const init = await page.evaluate(() => (window as any).init);
	expect(init).toMatchObject({
		version: '0.1',
		site: WEB_URL,
		theme: { mode: expect.any(String), colors: { background: expect.stringMatching(/^#\w{6}$/) } },
		context: { surface: 'channel', visible: true }
	});
	const expected = { site: WEB_URL, audience: site.origin, bot: did, nonce: 'first-nonce' };
	const launch = await verifyDashboardLaunch(init.statement, expected);
	expect(launch).toMatchObject({ surface: 'channel', server_id: space.id });
	expect(launch.channel_id).toMatch(/^channel:/);
	expect(JSON.stringify(init)).not.toContain(teo.did);
	// The site's page isn't in the address it came from, and nothing else of his is sent.
	expect(site.requests[0]).toEqual({
		path: `/slyng?theme=big&site=${encodeURIComponent(WEB_URL)}`,
		referer: undefined,
		cookie: undefined
	});

	// The same person every time, and someone else is someone else.
	await around(his).getByRole('button', { name: 'Close' }).click();
	await expect(openButton(his)).toBeVisible();
	await expect(his.getByText('They will see your IP address')).toBeHidden();
	await openButton(his).click();
	const again = await inside(his, site.origin);
	expect((await again.evaluate(() => (window as any).init)).statement.private_id).toBe(
		launch.private_id
	);
	await hers.goto(space.url('lounge'));
	await hers.getByRole('link', { name: 'standings' }).click();
	await openButton(hers).click();
	const forHer = await inside(hers, site.origin);
	expect((await forHer.evaluate(() => (window as any).init)).statement.private_id).not.toBe(
		launch.private_id
	);

	// At another origin it is another website: it closes, and says so again.
	const seen = other.requests.length;
	await maren.ok('PATCH', `/bots/${did}`, {
		dashboard: { name: 'Scores', url: other.url, surfaces: ['channel'] }
	});
	await expect(his.getByText('They will see your IP address')).toBeVisible();
	await expect(his.getByText(new URL(other.origin).host)).toBeVisible();
	expect(other.requests.length).toBe(seen);

	await maren.ok('DELETE', `/bots/${did}/servers/${space.id}`);
	await expect(his.getByText('This dashboard is gone')).toBeVisible();
	const audited = () =>
		sql(`SELECT * FROM idp_audit_log WHERE action = 'bot_dashboard' AND target_id = '${did}'`);
	await expect.poll(async () => (await audited())[0].length).toBe(4);
	site.stop();
	other.stop();
});

test('someone tells a dashboard who they are, and takes it back', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const site = await startDashboard();
	const { did } = await makeDashboardBot(maren, site.url, ['dm']);
	const space = await makeServer(maren, [teo]);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did });
	const { id: dm } = await teo.ok('POST', '/users/@me/channels', { recipient_id: did });

	const his = await teo.open(browser, `/channels/@me/${dm}`, phone);
	await his.getByRole('button', { name: 'Dashboards' }).click();
	expect(await fitsAcross(his)).toBe(true);
	await openButton(his).click();
	let page = await inside(his, site.origin);
	const box = (await his.locator('iframe[title="Scores"]').boundingBox())!;
	expect(box.width).toBeGreaterThan(330);
	const ask = (nonce: string) =>
		page.evaluate((nonce) => (window as any).ask('profile.request', { nonce }), nonce);

	// The bot could look up whose conversation this is.
	const { statement } = await page.evaluate(() => (window as any).init);
	expect(statement.surface).toBe('dm');
	expect(Object.keys(statement)).not.toContain('channel_id');

	const question = around(his).getByRole('dialog');
	let answer = ask('nonce-one');
	await expect(question).toContainText('Tell Umpire who you are?');
	// A click that was meant for the dashboard does nothing.
	expect(await question.getByRole('button', { name: 'Share', exact: true }).isDisabled()).toBe(
		true
	);
	await question.getByRole('button', { name: "Don't share" }).click();
	expect(await answer).toMatchObject({ error: 'refused' });
	expect(await ask('nonce-two')).toMatchObject({ error: 'too_soon' });
	// Neither does it ask again after opening it once more.
	await around(his).getByRole('button', { name: 'Reload' }).click();
	await expect.poll(() => site.requests.length).toBe(2);
	page = await inside(his, site.origin);
	expect(await ask('nonce-three')).toMatchObject({ error: 'too_soon' });

	await sql(`UPDATE dashboard_visit SET refused_at = NONE WHERE bot_did = '${did}'`);
	await his.reload();
	await his.getByRole('button', { name: 'Dashboards' }).click();
	await openButton(his).click();
	page = await inside(his, site.origin);
	answer = ask('nonce-four');
	await question.getByRole('button', { name: 'Share', exact: true }).click();
	const expected = { site: WEB_URL, audience: site.origin, bot: did };
	const told = await verifyDashboardLaunch((await answer).value, {
		...expected,
		nonce: 'nonce-four'
	});
	expect(told.profile).toMatchObject({
		did: teo.did,
		username: teo.username,
		display_name: 'Teo'
	});

	await his.goto('/settings?tab=bots');
	await his.getByRole('button', { name: 'Stop sharing with Umpire' }).click();
	await expect(his.getByRole('button', { name: 'Stop sharing with Umpire' })).toBeHidden();
	expect(await fitsAcross(his)).toBe(true);

	const { path } = await teo.ok('POST', `/channels/${dm}/dashboards/open`, {
		bot_did: did,
		origin: site.origin
	});
	const { body } = await request('POST', '/dashboards/session', { ticket: path.split('#')[1] });
	const { body: next } = await request('POST', '/dashboards/statement', {
		grant: body.grant,
		nonce: 'nonce-five'
	});
	expect(next.private_id).toBe(told.private_id);
	expect(next.profile).toBeUndefined();

	// With the bot goes all that was kept about its visitors.
	await request('POST', '/dashboards/profile', { grant: body.grant, share: true });
	expect(await teo.ok('GET', '/dashboards/shared')).toHaveLength(1);
	await maren.ok('DELETE', `/bots/${did}`, maren.sure);
	expect(await teo.ok('GET', '/dashboards/shared')).toEqual([]);
	expect(await sql(`SELECT * FROM dashboard_visit WHERE bot_did = '${did}'`)).toEqual([[]]);
	site.stop();
});

test('someone tells a dashboard who their friends are, and takes only that back', async ({
	browser
}) => {
	const names = ['Maren', 'Teo', 'Priya', 'Sam', 'Lior', 'Noor'];
	const [maren, teo, priya, sam, lior, noor] = await Promise.all(names.map((n) => signUp(n)));
	const site = await startDashboard();
	const { did } = await makeDashboardBot(maren, site.url);
	const space = await makeServer(maren, [teo, priya, sam, noor]);
	const elsewhere = await makeServer(maren, [lior]);
	const show = async (id: string): Promise<string> => {
		await maren.ok('POST', `/servers/${id}/bots`, { did });
		const body = { name: 'standings', type: 'dashboard', bot_did: did };
		return (await maren.ok('POST', `/servers/${id}/channels`, body)).id;
	};
	const [here, there] = [await show(space.id), await show(elsewhere.id)];
	for (const friend of [priya, sam, lior]) {
		await teo.ok('POST', '/users/@me/friends', { user_id: friend.did });
		await friend.ok('POST', `/users/@me/friends/${encodeURIComponent(teo.did)}/accept`, {});
	}
	/** Opens it without a browser, and gives back the grant. */
	const visit = async (who: Person, channel: string): Promise<string> => {
		const opening = { bot_did: did, origin: site.origin };
		const { path } = await who.ok('POST', `/channels/${channel}/dashboards/open`, opening);
		const { body } = await request('POST', '/dashboards/session', { ticket: path.split('#')[1] });
		return body.grant;
	};
	const share = (what: 'profile' | 'friends', grant: string) =>
		request('POST', `/dashboards/${what}`, { grant, share: true });
	// Sam opens it and says nothing. Lior is in another server, and Noor is no friend.
	const sams = await visit(sam, here);
	await share('profile', await visit(priya, here));
	await share('profile', await visit(lior, there));
	await share('profile', await visit(noor, here));

	const his = await teo.open(browser, `/channels/${space.id}/${here}`, phone);
	await openButton(his).click();
	let page = await inside(his, site.origin);
	const ask = (type: string, nonce: string) =>
		page.evaluate(([type, nonce]) => (window as any).ask(type, { nonce }), [type, nonce]);
	const check = (statement: unknown, nonce: string) =>
		verifyDashboardLaunch(statement, { site: WEB_URL, audience: site.origin, bot: did, nonce });
	const question = around(his).getByRole('dialog');

	let answer = ask('friends.request', 'nonce-one');
	await expect(question).toContainText('Tell Umpire who your friends are?');
	await expect(question).toContainText('It would get your ID, username, name and picture');
	await expect(question).toContainText('some may be missing');
	await question.getByRole('button', { name: "Don't share" }).click();
	expect(await answer).toMatchObject({ error: 'refused' });
	expect(await ask('friends.request', 'nonce-two')).toMatchObject({ error: 'too_soon' });
	// That wasn't a no to the smaller question.
	answer = ask('profile.request', 'nonce-three');
	await question.getByRole('button', { name: 'Share', exact: true }).click();
	const known = await check((await answer).value, 'nonce-three');
	expect(known.profile?.did).toBe(teo.did);
	expect(known.friends).toBeUndefined();

	await sql(`UPDATE dashboard_visit SET friends_refused_at = NONE WHERE bot_did = '${did}'`);
	await his.reload();
	await openButton(his).click();
	page = await inside(his, site.origin);
	answer = ask('friends.request', 'nonce-four');
	await expect(question).toContainText('It already knows who you are');
	await question.getByRole('button', { name: 'Share', exact: true }).click();
	const told = await check((await answer).value, 'nonce-four');
	expect(told).toMatchObject({ profile: { did: teo.did }, friends: [priya.did] });
	// Not asked a second time, and the list is the one of that moment.
	await share('profile', sams);
	await priya.ok('POST', '/users/@me/blocklist', { user_id: teo.did });
	const { value } = await ask('friends.request', 'nonce-five');
	expect((await check(value, 'nonce-five')).friends).toEqual([sam.did]);

	await around(his).getByRole('button', { name: 'Access' }).click();
	expect(await fitsAcross(his)).toBe(true);
	await question.getByRole('button', { name: 'Stop sharing friends' }).click();
	await expect
		.poll(() => teo.ok('GET', '/dashboards/shared'))
		.toMatchObject([{ bot_did: did, shares_friends: false }]);
	const less = await check((await ask('statement.new', 'nonce-six')).value, 'nonce-six');
	expect(less.profile?.did).toBe(teo.did);
	expect(less.friends).toBeUndefined();
	expect(await ask('friends.request', 'nonce-seven')).toMatchObject({ error: 'too_soon' });

	// The same in the settings.
	const grant = await visit(teo, here);
	await share('friends', grant);
	await his.goto('/settings?tab=bots');
	await expect(his.getByText('Also knows your friends')).toBeVisible();
	expect(await fitsAcross(his)).toBe(true);
	await his.getByRole('button', { name: 'Stop sharing friends with Umpire' }).click();
	await expect(his.getByText('Also knows your friends')).toBeHidden();
	await expect(his.getByRole('button', { name: 'Stop sharing with Umpire' })).toBeVisible();

	// None in direct messages, and none without the profile.
	await share('friends', grant);
	const { id: dm } = await teo.ok('POST', '/users/@me/channels', { recipient_id: did });
	const direct = await visit(teo, dm);
	const state = async (grant: string) =>
		(await request('POST', '/dashboards/statement', { grant, nonce: 'nonce-eight' })).body;
	expect((await state(grant)).friends).toEqual([sam.did]);
	expect(await state(direct)).toMatchObject({ profile: { did: teo.did } });
	expect((await state(direct)).friends).toBeUndefined();
	expect(await share('friends', direct)).toMatchObject({
		status: 400,
		body: { code: 'not_in_server' }
	});
	await teo.ok('DELETE', `/dashboards/shared/${encodeURIComponent(did)}`);
	const nobody = await state(grant);
	expect(nobody.private_id).toBe(told.private_id);
	expect(nobody.profile).toBeUndefined();
	expect(nobody.friends).toBeUndefined();
	site.stop();
});

test('a dashboard opens in a call, and in a tab, while the bot is there', async ({ browser }) => {
	const maren = await signUp('Maren');
	const site = await startDashboard();
	const { did, token } = await makeDashboardBot(maren, site.url, ['call']);
	const space = await makeServer(maren, [], [{ name: 'Workbench', type: 'voice' }]);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did });
	const hers = await maren.open(browser, space.url('Workbench'));
	await hers.getByRole('button', { name: 'Join voice' }).click();
	await expect(hers.getByText('Encrypted', { exact: true })).toBeVisible();
	await expect(hers.getByRole('button', { name: 'Dashboards' })).toBeHidden();

	const client = new Client({ url: `http://localhost:${BOT_PORT}` });
	client.on('error', () => {});
	const ready = new Promise((done) => client.once('ready', done));
	await client.login(token);
	await ready;
	const call = await (client.channels.cache.get(space.channels.Workbench) as VoiceChannel).join();
	await hers.getByRole('button', { name: 'Dashboards' }).click();
	await openButton(hers).click();
	const page = await inside(hers, site.origin);
	expect((await page.evaluate(() => (window as any).init)).context.surface).toBe('call');
	// A dashboard can end itself, and then the call is back.
	await page.evaluate(() => (window as any).port.postMessage({ type: 'close' }));
	await expect(hers.locator('iframe[title="Scores"]')).toBeHidden();

	await hers.getByRole('button', { name: 'Dashboards' }).click();
	const opening = hers.context().waitForEvent('page');
	await hers.getByRole('button', { name: 'Open in a tab' }).click();
	const tab = await opening;
	const inTab = await inside(tab, site.origin);
	await expect(tab.locator('#domain')).toHaveText(new URL(site.origin).host);
	expect(tab.url()).not.toContain('#');
	expect(await tab.evaluate(() => window.opener)).toBeNull();
	expect(await fitsAcross(tab)).toBe(true);

	await call.leave();
	await expect(hers.getByRole('dialog')).toBeHidden();
	await expect(hers.getByRole('button', { name: 'Dashboards' })).toBeHidden();
	// The tab doesn't get another statement either.
	await inTab.evaluate(() => (window as any).hello('later-nonce'));
	await expect(tab.getByText("This bot isn't here anymore.")).toBeVisible();
	expect(tab.frames().some((f) => f.url().startsWith(site.origin))).toBe(false);
	await client.destroy();
	site.stop();
});

test("released apps don't hear of dashboard channels", async () => {
	const maren = await signUp('Maren');
	const site = await startDashboard();
	const space = await makeServer(maren);
	const { did } = await makeDashboardBot(maren, site.url);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did });
	const ws = new WebSocket(`${API_URL.replace('http', 'ws')}/ws`);
	const frames: { op: number; d: any }[] = [];
	ws.onmessage = ({ data }) => void frames.push(JSON.parse(data));
	await new Promise((open) => (ws.onopen = open));
	const send = (op: number, d: unknown) =>
		ws.send(JSON.stringify({ event: 'message', data: { op, d } }));
	send(1, { token: maren.token });
	send(3, { channel_ids: [space.id, space.channels.lounge] });
	await expect.poll(() => frames.some((f) => f.op === 70)).toBe(true);

	const make = (body: object) => maren.call('POST', `/servers/${space.id}/channels`, body);
	expect((await make({ name: 'x', type: 'dashboard' })).status).toBe(400);
	const stranger = await makeDashboardBot(maren, site.url);
	const other = { name: 'x', type: 'dashboard', bot_did: stranger.did };
	expect((await make(other)).status).toBe(400);
	const { body: channel } = await make({ name: 'standings', type: 'dashboard', bot_did: did });
	await maren.ok('PATCH', `/channels/${channel.id}`, { name: 'table' });
	await expect.poll(() => frames.filter((f) => f.op === WsOp.DASHBOARD_CHANNEL).length).toBe(2);
	expect(
		frames.filter(
			(f) =>
				[WsOp.CHANNEL_CREATE, WsOp.CHANNEL_UPDATE].includes(f.op as never) &&
				JSON.stringify(f).includes(channel.id)
		)
	).toEqual([]);

	const names = async (path: string) =>
		(await maren.ok('GET', `/servers/${space.id}/channels${path}`)).map((c: any) => c.name);
	expect(await names('')).toEqual(['general', 'lounge']);
	expect(await names('?dashboards=true')).toEqual(['general', 'lounge', 'table']);
	const message = { content: 'hello?' };
	expect((await maren.call('POST', `/channels/${channel.id}/messages`, message)).status).not.toBe(
		201
	);
	ws.close();
	site.stop();
});
