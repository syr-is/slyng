import { expect, test, type Page } from '@playwright/test';
import { CALL_KEYS } from '../lib/call';
import { API_URL, apiEnv } from '../lib/env';
import { makeServer, say, signUp, type Person } from '../lib/people';
import { pushService } from '../lib/push';
import { row, send } from '../lib/ui';

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

/** As the sender alone does, so that the other side stays a request. */
const write = async (from: Person, to: Person): Promise<string> =>
	(await from.ok('POST', '/users/@me/channels', { recipient_id: to.did })).id;

const states = async (who: Person) =>
	(await who.ok('GET', '/users/@me/channels')).map((c: { state: string }) => c.state);

/** Everything the server sends this person from now on. */
async function listen(who: Person, ...channel_ids: string[]) {
	const ws = new WebSocket(`${API_URL.replace('http', 'ws')}/ws`);
	const got: { op: number; d: any }[] = [];
	ws.onmessage = (m) => got.push(JSON.parse(m.data as string));
	const emit = (op: number, d: unknown) =>
		ws.send(JSON.stringify({ event: 'message', data: { op, d } }));
	await new Promise((done) => (ws.onopen = done));
	emit(1, { token: who.token });
	emit(3, { channel_ids });
	await expect.poll(() => got.some((e) => e.op === 70)).toBe(true);
	return { got, emit, ops: () => got.map((e) => e.op), close: () => ws.close() };
}

const openRequests = async (page: Page, small: boolean) => {
	if (small) await page.getByRole('button', { name: 'Menu' }).click();
	await page.getByRole('link', { name: 'Message requests' }).click();
	await expect(page.getByRole('heading', { name: 'Message requests' })).toBeVisible();
	// The drawer stays open until it is closed.
	if (small) await page.getByRole('button', { name: 'Menu' }).click();
};

for (const [size, options] of [
	['desktop', {}],
	['phone', phone]
] as const) {
	test(`a stranger's message waits to be accepted, on ${size}`, async ({ browser }) => {
		const small = size === 'phone';
		const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
		await makeServer(maren, [teo]);
		const page = await maren.open(browser, '/channels/@me', options);
		const pictures: string[] = [];
		page.on('request', (r) => {
			if (decodeURIComponent(r.url()).includes('stranger')) pictures.push(r.url());
		});

		const dm = await write(teo, maren);
		expect(await states(maren)).toEqual([]);
		await teo.ok('POST', `/channels/${dm}/messages`, {
			content: 'is the lathe still for sale? http://localhost/stranger-page',
			attachments: [
				{
					url: `${apiEnv.S3_PUBLIC_URL}/stranger.png`,
					filename: 'stranger.png',
					mime_type: 'image/png',
					size: 10
				}
			]
		});

		await openRequests(page, small);
		await page.getByRole('main').getByRole('link', { name: /Teo/ }).click();
		const request = page.getByRole('region', { name: 'Message request' });
		await expect(page.getByTestId('request-messages')).toContainText(
			'is the lathe still for sale?'
		);
		await expect(page.getByTestId('request-messages')).toContainText(
			'Picture, shown once you accept'
		);
		await expect(request).toContainText('Servers in common: Tuesday Repair Club');
		await expect(page.getByRole('textbox', { name: /^Message / })).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Start call' })).toHaveCount(0);
		await say(teo, dm, 'I can pick it up');
		await expect(page.getByTestId('request-messages')).toContainText('I can pick it up');
		expect(pictures).toEqual([]);
		await page.screenshot({ path: test.info().outputPath('request.png') });

		await request.getByRole('button', { name: 'Accept' }).click();
		await expect(row(page, 'I can pick it up')).toBeVisible();
		await expect.poll(() => pictures.length).toBeGreaterThan(0);
		await send(page, 'Yes, come by');
		await expect(row(page, 'Yes, come by')).toBeVisible();
		expect(await states(maren)).toEqual(['accepted']);
	});
}

test('declining hides it for good on every device, and the sender is not told', async ({
	browser
}) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const dm = await write(teo, maren);
	const theirs = await teo.open(browser, `/channels/@me/${dm}`);
	await send(theirs, 'hello there');
	await expect(theirs.getByText('gets this as a message request')).toBeVisible();

	const [one, two] = await Promise.all(
		[1, 2].map(() => maren.open(browser, '/channels/@me/message-requests'))
	);
	const entry = (page: Page) => page.getByRole('main').getByRole('link', { name: /Teo/ });
	await expect(entry(two)).toBeVisible();
	const sender = await listen(teo, dm);
	await entry(one).click();
	await one.getByRole('button', { name: 'Decline' }).click();
	await expect(one.getByText('No message requests.')).toBeVisible();
	await expect(entry(two)).toHaveCount(0);

	await send(theirs, 'anyone?');
	await expect(row(theirs, 'anyone?')).toBeVisible();
	expect(await states(maren)).toEqual([]);
	expect(sender.ops()).not.toContain(72);
	const mine = await teo.ok('GET', '/users/@me/channels');
	expect(mine[0]).toMatchObject({ state: 'accepted', awaiting: true });
	sender.close();
});

test('until it is accepted nothing rings, pushes or types, whatever way is tried', async () => {
	const [maren, teo, sam] = await Promise.all(['Maren', 'Teo', 'Sam'].map((n) => signUp(n)));
	const push = await pushService();
	await maren.ok('POST', '/notifications/push', push.subscription);
	const opened = await Promise.all([write(teo, maren), write(teo, maren), write(teo, maren)]);
	expect(new Set(opened).size).toBe(1);
	const dm = opened[0];

	const hears = await listen(maren, dm);
	const writes = await listen(teo, dm);
	await say(teo, dm, 'one');
	await say(teo, dm, 'two');
	writes.emit(5, { channel_id: dm });
	writes.emit(7, { channel_id: dm, self_mute: false, self_deaf: false });
	const call = () => teo.call('POST', '/voice/token', { channel_id: dm, ...CALL_KEYS });
	expect((await call()).status).toBe(403);
	expect((await teo.call('POST', '/groups', { user_ids: [maren.did] })).status).toBe(403);
	expect((await teo.call('POST', `/channels/${dm}/request`, { action: 'accept' })).status).toBe(
		404
	);
	expect((await sam.call('POST', `/channels/${dm}/request`, { action: 'accept' })).status).toBe(
		403
	);
	await new Promise((r) => setTimeout(r, 1000));
	expect(push.received).toHaveLength(0);
	expect(hears.ops()).not.toContain(25);
	expect(hears.ops()).not.toContain(36);

	await maren.ok('POST', `/channels/${dm}/request`, { action: 'accept' });
	writes.emit(5, { channel_id: dm });
	await expect.poll(hears.ops).toContain(25);
	expect((await call()).status).toBe(201);
	await say(teo, dm, 'three');
	await expect.poll(() => push.received.length).toBe(1);
	hears.close();
	writes.close();
	push.close();
});

test('friends skip requests, and becoming friends accepts one', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const dm = await write(teo, maren);
	await say(teo, dm, 'hi, it is me from the club');
	expect(await states(maren)).toEqual(['request']);
	await teo.ok('POST', '/users/@me/friends', { user_id: maren.did });
	await maren.ok('POST', `/users/@me/friends/${encodeURIComponent(teo.did)}/accept`);
	expect(await states(maren)).toEqual(['accepted']);
});

test('someone can only write to so many new people in an hour', async () => {
	const teo = await signUp('Teo');
	const others: Person[] = [];
	for (let i = 0; i < 21; i++) others.push(await signUp(`P${i}`));
	const dms = await Promise.all(others.map((o) => write(teo, o)));
	const sent = await Promise.all(
		dms.map((dm) => teo.call('POST', `/channels/${dm}/messages`, { content: 'buy now' }))
	);
	expect(sent.filter((r) => r.status === 429)).toHaveLength(1);
	expect(sent.filter((r) => r.status === 201)).toHaveLength(20);
});

test('bots write first only where they share a server, and never encrypted', async ({
	browser
}) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const { bot, token } = await maren.ok('POST', '/bots', {
		username: `helper_${Date.now()}`,
		display_name: 'Helper'
	});
	const space = await makeServer(maren, [teo]);
	const open = async (recipient_id: string) => {
		const res = await fetch(`${API_URL}/api/users/@me/channels`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', authorization: `Bot ${token}` },
			body: JSON.stringify({ recipient_id })
		});
		return { status: res.status, body: await res.json() };
	};
	expect((await open(teo.did)).status).toBe(403);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	expect((await open(teo.did)).status).toBe(201);

	const dm = await write(maren, bot);
	expect((await open(maren.did)).body.id).toBe(dm);
	const page = await maren.open(browser, `/channels/@me/${dm}`);
	await send(page, 'what can you do?');
	await expect(row(page, 'what can you do?')).toBeVisible();
	await page.getByRole('button', { name: 'Not encrypted' }).click();
	await expect(page.getByRole('dialog')).toContainText('This is a bot');
	await expect(page.getByRole('button', { name: 'Turn on encryption' })).toHaveCount(0);
	const keys = await maren.call('POST', `/channels/${dm}/encryption`, {
		body: '{}',
		signature: 'A'.repeat(86),
		keys: []
	});
	expect(keys).toMatchObject({ status: 400, body: { message: expect.stringContaining('bots') } });
});
