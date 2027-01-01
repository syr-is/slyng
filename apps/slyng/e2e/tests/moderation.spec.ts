import { expect, test } from '@playwright/test';
import { CALL_KEYS } from '../lib/call';
import { makeServer, say, signUp } from '../lib/people';
import { row, send } from '../lib/ui';

test('a timeout stops posting, reacting and calls until it ends', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(
		maren,
		[teo],
		[{ name: 'lounge' }, { name: 'Workbench', type: 'voice' }]
	);
	const lounge = space.channels.lounge;
	const message = await say(maren, lounge, 'Soldering starts at seven');
	const [mod, member] = await Promise.all([
		maren.open(browser, space.url('lounge')),
		teo.open(browser, space.url('lounge'))
	]);
	await send(member, 'I will bring the iron');
	await expect(row(mod, 'bring the iron')).toBeVisible();

	await row(mod, 'bring the iron').getByText('Teo').first().click();
	await mod.getByRole('button', { name: 'Moderation View' }).click();
	await mod.getByRole('button', { name: 'Time out…' }).click();
	await mod.getByLabel('For', { exact: true }).selectOption({ label: '1 hour' });
	await mod.getByLabel('Reason (optional)').fill('Cooling off');
	await mod.getByRole('button', { name: 'Time out', exact: true }).click();
	await expect(mod.getByText('Timed out until')).toBeVisible();

	await expect(member.getByText(/A moderator timed you out until/)).toBeVisible();
	await expect(member.getByRole('textbox', { name: /^Message / })).toHaveCount(0);
	const post = () => teo.call('POST', `/channels/${lounge}/messages`, { content: 'hello?' });
	expect((await post()).status).toBe(403);
	const react = await teo.call('POST', `/channels/${lounge}/messages/${message.id}/reactions`, {
		kind: 'unicode',
		value: '😡'
	});
	expect(react.status).toBe(403);
	const call = await teo.call('POST', '/voice/token', {
		channel_id: space.channels.Workbench,
		...CALL_KEYS
	});
	expect(call.status).toBe(403);
	expect((await teo.call('GET', `/channels/${lounge}/messages`)).status).toBe(200);

	// Leaving and coming back doesn't clear it.
	await teo.ok('DELETE', `/servers/${space.id}/members/@me`);
	const invite = await maren.ok('POST', `/servers/${space.id}/invites`, {});
	await teo.ok('POST', `/invites/${invite.code}`, {});
	expect((await post()).status).toBe(403);

	await maren.ok('DELETE', `/servers/${space.id}/members/${teo.did}/timeout`);
	expect((await post()).status).toBe(201);

	const log = await maren.ok('GET', `/servers/${space.id}/audit-log`);
	const actions = log.items.map((i: any) => i.action);
	expect(actions).toEqual(expect.arrayContaining(['member_timeout', 'member_timeout_end']));
	expect(log.items.find((i: any) => i.action === 'member_timeout').reason).toBe('Cooling off');
});

test('a timeout lifts itself, and hangs up a call in progress', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo], [{ name: 'Workbench', type: 'voice' }]);
	const page = await teo.open(browser, space.url('Workbench'));
	await page.getByRole('button', { name: /join/i }).first().click();
	const states = () => maren.ok('GET', `/servers/${space.id}/voice-states`);
	await expect.poll(async () => Object.keys(await states()).length).toBe(1);

	await maren.ok('PUT', `/servers/${space.id}/members/${teo.did}/timeout`, { seconds: 4 });
	await expect.poll(async () => Object.keys(await states()).length).toBe(0);
	await expect(page.getByRole('button', { name: /disconnect|leave call/i })).toHaveCount(0);

	const body = { channel_id: space.channels.Workbench, ...CALL_KEYS };
	expect((await teo.call('POST', '/voice/token', body)).status).toBe(403);
	await expect
		.poll(async () => (await teo.call('POST', '/voice/token', body)).status, { timeout: 8000 })
		.toBe(201);
});

test('only people with the permission, and above the target, can time someone out', async () => {
	const [maren, teo, wick] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Wick')]);
	const space = await makeServer(maren, [teo, wick]);
	const timeout = (who: typeof teo, did: string) =>
		who.call('PUT', `/servers/${space.id}/members/${did}/timeout`, { seconds: 60 });
	expect((await timeout(teo, wick.did)).status).toBe(403);

	const role = await maren.ok('POST', `/servers/${space.id}/roles`, {
		name: 'Helper',
		permissions_allow: (1n << 14n).toString()
	});
	await maren.ok('POST', `/servers/${space.id}/members/${teo.did}/roles/${role.id}`);
	expect((await timeout(teo, maren.did)).status).toBe(400);
	expect((await timeout(teo, wick.did)).status).toBe(200);
});

test('slow mode makes members wait and leaves moderators alone', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const lounge = space.channels.lounge;
	const page = await teo.open(browser, space.url('lounge'));
	await expect(page.getByRole('textbox', { name: /^Message / })).toBeVisible();
	// Listed by now, so the page is listening for changes to the channel.
	await expect(page.getByText(/^online — 1$/i)).toBeVisible();
	await maren.ok('PATCH', `/channels/${lounge}`, { slow_mode_seconds: 5 });

	await send(page, 'First');
	await expect(page.getByText(/You can post again in \ds/)).toBeVisible();
	await send(page, 'Second');
	await expect(row(page, 'Second')).toHaveCount(0);

	const burst = await Promise.all(
		[1, 2, 3].map((n) => teo.call('POST', `/channels/${lounge}/messages`, { content: `n${n}` }))
	);
	expect(burst.map((r) => r.status)).toEqual([429, 429, 429]);
	expect(burst[0].body.message).toMatch(/^Slow mode is on\. Try again in \ds\.$/);

	await say(maren, lounge, 'one');
	await say(maren, lounge, 'two');

	// What they typed is still there once the wait is over.
	await expect(page.getByText(/You can post again in/)).toHaveCount(0, { timeout: 8000 });
	await page.getByTitle('Send', { exact: true }).click();
	await expect(row(page, 'Second')).toBeVisible();
});

test('a change of the channel is not undone by an older list', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const page = await teo.open(browser);
	let asked = 0;
	// The answer to the second time it asks is from before the change.
	await page.route(/\/channels\?dashboards=true$/, async (route) => {
		const response = await route.fetch();
		if (++asked === 2) {
			await maren.ok('PATCH', `/channels/${space.channels.lounge}`, { topic: 'Bring snacks' });
			await expect(page.getByText('Bring snacks')).toBeVisible();
		}
		await route.fulfill({ response });
	});
	await page.goto(space.url('lounge'));
	await expect.poll(() => asked).toBeGreaterThan(2);
	await page.waitForTimeout(1000);
	await expect(page.getByText('Bring snacks')).toBeVisible();
});

test('members can report a message, and moderators can deal with it', async ({ browser }) => {
	const [maren, teo, wick] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Wick')]);
	const space = await makeServer(maren, [teo, wick]);
	await say(wick, space.channels.lounge, 'Cheap radios, click here');
	const [mod, member] = await Promise.all([
		maren.open(browser, space.url('lounge')),
		teo.open(browser, space.url('lounge'))
	]);

	await row(member, 'Cheap radios').hover();
	await row(member, 'Cheap radios').getByTitle('Report to moderators').click();
	await member.getByLabel(/Anything they should know/).fill('Third one today');
	await member.getByRole('button', { name: 'Send report' }).click();
	await expect(member.getByText('Sent to the moderators')).toBeVisible();

	await expect(mod.getByLabel('1 open report')).toBeVisible();
	await mod.getByRole('button', { name: /Tuesday Repair Club/ }).click();
	await mod.getByRole('menuitem', { name: /Reports/ }).click();
	const sheet = mod.getByRole('dialog', { name: 'Reports' });
	await expect(sheet.getByText('Cheap radios, click here')).toBeVisible();
	await expect(sheet.getByText('Third one today')).toBeVisible();
	await expect(sheet.getByText('Reported by Teo')).toBeVisible();
	await sheet.getByRole('button', { name: 'Resolve' }).click();
	await expect(sheet.getByText('Resolved by Maren')).toBeVisible();
	await expect(mod.getByLabel('1 open report')).toHaveCount(0);

	// Members can't read reports, and the log never says who made one.
	expect((await wick.call('GET', `/servers/${space.id}/reports`)).status).toBe(403);
	const log = await maren.ok('GET', `/servers/${space.id}/audit-log?action=report_close`);
	expect(log.items).toHaveLength(1);
	expect(JSON.stringify(log.items)).not.toContain(teo.did);
});

test('people can be reported once at a time, but not yourself', async () => {
	const [maren, teo, wick] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Wick')]);
	const space = await makeServer(maren, [teo, wick]);
	const report = (did: string) =>
		teo.call('POST', `/servers/${space.id}/members/${did}/report`, { reason: 'harassment' });
	expect((await report(wick.did)).status).toBe(201);
	expect((await report(wick.did)).status).toBe(409);
	expect((await report(teo.did)).status).toBe(400);
});
