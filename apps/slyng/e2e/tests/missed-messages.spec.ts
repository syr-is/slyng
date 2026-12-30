import { expect, test } from '@playwright/test';
import { API_URL } from '../lib/env';
import { makeServer, openDm, say, signUp } from '../lib/people';
import { row } from '../lib/ui';

test('a message sent while the conversation is loading shows up', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const { lounge } = space.channels;
	const dm = await openDm(maren, teo);
	for (const [channel, path] of [
		[lounge, space.url('lounge')],
		[dm, `/channels/@me/${dm}`]
	]) {
		await say(maren, channel, 'sent before');
		const page = await teo.open(browser);
		// The list is read, and only then the next message is sent.
		let sent = false;
		await page.route(/\/messages\?/, async (route) => {
			if (sent) return route.continue();
			sent = true;
			const response = await route.fetch();
			await say(maren, channel, 'sent in between');
			await route.fulfill({ response });
		});
		await page.goto(path);
		await expect(row(page, 'sent before')).toBeVisible();
		await expect(row(page, 'sent in between')).toBeVisible();
	}
});

test('messages sent while the connection was down show up, in order', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const { lounge } = space.channels;
	const page = await teo.open(browser);
	let drop = () => {};
	let online = true;
	await page.routeWebSocket(/\/ws/, (ws) => {
		if (!online) return ws.onMessage(() => void ws.close());
		ws.connectToServer();
		drop = () => void ws.close();
	});
	await say(maren, lounge, 'number 0');
	await page.goto(space.url('lounge'));
	await expect(row(page, 'number 0')).toBeVisible();
	await say(maren, lounge, 'number 1');
	await expect(row(page, 'number 1')).toBeVisible();

	online = false;
	drop();
	// More than one page of them.
	for (let i = 2; i < 58; i++) await say(maren, lounge, `number ${i}`);
	await expect(row(page, 'number 57')).toHaveCount(0);
	online = true;
	await expect(row(page, 'number 57')).toBeVisible({ timeout: 40_000 });
	const shown = await page.getByText(/^number \d+$/).allTextContents();
	expect(shown).toEqual(Array.from({ length: 58 }, (_, i) => `number ${i}`));
});

test('subscribing right after signing in works, as the apps do on a reconnect', async () => {
	const maren = await signUp('Maren');
	const { lounge } = (await makeServer(maren)).channels;
	const ws = new WebSocket(`${API_URL.replace('http', 'ws')}/ws`);
	const frames: { op: number; d: any }[] = [];
	ws.onmessage = ({ data }) => void frames.push(JSON.parse(data));
	await new Promise((open) => (ws.onopen = open));
	const send = (op: number, d: unknown) =>
		ws.send(JSON.stringify({ event: 'message', data: { op, d } }));
	send(1, { token: maren.token });
	send(3, { channel_ids: [lounge] });
	// It answers once the channel's messages come through.
	await expect.poll(() => frames.find((f) => f.op === 70)?.d).toEqual({ channel_ids: [lounge] });
	await say(maren, lounge, 'still here');
	await expect.poll(() => frames.find((f) => f.op === 20)?.d.content).toBe('still here');
	ws.close();
});
