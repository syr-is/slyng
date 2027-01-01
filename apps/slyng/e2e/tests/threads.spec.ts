import { expect, test } from '@playwright/test';
import { makeServer, say, signUp } from '../lib/people';
import { pushService } from '../lib/push';
import { sql } from '../lib/server';
import { row, send } from '../lib/ui';

test('a thread is started from a message and lives beside the channel', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const { lounge } = space.channels;
	await say(teo, lounge, 'which drill should I buy?');

	const mine = await maren.open(browser, space.url('lounge'));
	const theirs = await teo.open(browser, space.url('lounge'));
	const question = row(mine, 'which drill should I buy?');
	// The box to write in moves the messages up once it is there.
	await expect(mine.getByRole('textbox', { name: /^Message / })).toBeVisible();
	await question.hover();
	await question.getByTitle('Start a thread').click();
	await mine.getByRole('textbox', { name: 'Name' }).fill('Drill advice');
	await mine.getByRole('button', { name: 'Start thread' }).click();
	await expect(mine.getByRole('link', { name: 'in #lounge' })).toBeVisible();
	await expect(mine.getByText('No messages in this thread yet.')).toBeVisible();
	await send(mine, 'the cordless one');
	await expect(mine.getByText('the cordless one')).toBeInViewport();
	await expect(mine.getByText('which drill should I buy?')).toBeInViewport();
	await mine.screenshot({ path: test.info().outputPath('thread.png') });

	// Teo asked, so follows it: live, unread, and out of the channel itself.
	await expect(theirs.getByRole('link', { name: 'Drill advice 1 message' })).toBeVisible();
	await expect(theirs.getByText('the cordless one')).toHaveCount(0);
	const inSidebar = theirs.getByRole('link', { name: 'Drill advice Unread' });
	await expect(inSidebar).toBeVisible();
	await theirs.screenshot({ path: test.info().outputPath('channel.png') });
	await theirs.reload();
	await inSidebar.click();
	await expect(theirs.getByText('the cordless one')).toBeVisible();
	await expect(inSidebar).toHaveCount(0);
	await theirs.reload();
	await expect(theirs.getByText('the cordless one')).toBeVisible();
	await expect(theirs.getByRole('link', { name: 'Drill advice', exact: true })).toBeVisible();
	await expect(inSidebar).toHaveCount(0);

	await theirs.setViewportSize({ width: 390, height: 780 });
	await expect(theirs.getByRole('navigation').getByText('Friends')).toBeVisible();
	await theirs.reload();
	await expect(theirs.getByText('the cordless one')).toBeVisible();
	await expect(theirs.getByRole('heading', { name: 'Drill advice' })).toBeInViewport({ ratio: 1 });
	await theirs.screenshot({ path: test.info().outputPath('phone.png') });
	await theirs.setViewportSize({ width: 1280, height: 720 });

	await theirs.getByRole('button', { name: 'Unfollow' }).click();
	await expect(theirs.getByRole('link', { name: 'Drill advice', exact: true })).toHaveCount(0);
	await theirs.setViewportSize({ width: 390, height: 780 });
	await expect(theirs.getByRole('heading', { name: 'Drill advice' })).toBeVisible();
	await theirs.setViewportSize({ width: 1280, height: 720 });

	// Maren started it, so can put it away. Teo reopens it by answering.
	await mine.getByRole('button', { name: 'Thread options' }).click();
	await mine.getByRole('menuitem', { name: 'Archive' }).click();
	await expect(mine.getByText('Archived', { exact: true })).toBeVisible();
	await theirs.getByRole('link', { name: 'in #lounge' }).click();
	await theirs.getByRole('button', { name: 'Threads', exact: true }).click();
	await expect(theirs.getByText('No active threads.')).toBeVisible();
	await theirs.getByRole('tab', { name: 'Archived' }).click();
	await theirs
		.getByRole('dialog')
		.getByRole('link', { name: /Drill advice/ })
		.click();
	await send(theirs, 'got it, thanks');
	await expect(mine.getByText('got it, thanks')).toBeVisible();
	await expect(mine.getByText('Archived', { exact: true })).toHaveCount(0);
});

test('a thread is as private as its channel', async () => {
	const [maren, teo, priya] = await Promise.all(['Maren', 'Teo', 'Priya'].map((n) => signUp(n)));
	const space = await makeServer(maren, [teo, priya]);
	const { lounge } = space.channels;
	const { id: message_id } = await say(maren, lounge, `plans <@${teo.did}>`);
	const start = { name: 'Plans', message_id };
	const thread = await maren.ok('POST', `/channels/${lounge}/threads`, start);
	expect((await teo.call('POST', `/channels/${lounge}/threads`, start)).status).toBe(409);
	await say(teo, thread.id, 'nobody else should see this');

	await maren.ok('PUT', `/servers/${space.id}/overrides`, {
		scope_type: 'channel',
		scope_id: lounge,
		target_type: 'user',
		target_id: teo.did,
		allow: '0',
		deny: '2'
	});
	const denied = await teo.call('GET', `/channels/${lounge}/messages`);
	expect(denied.status).toBe(403);
	for (const path of ['messages', 'thread', 'pins']) {
		expect((await teo.call('GET', `/channels/${thread.id}/${path}`)).status).toBe(403);
	}
	expect((await teo.call('POST', `/channels/${thread.id}/messages`, { content: 'x' })).status).toBe(
		403
	);
	expect(await teo.ok('GET', `/servers/${space.id}/threads`)).toEqual([]);
	const found = await teo.ok('GET', `/servers/${space.id}/messages/search?q=nobody`);
	expect(found.total).toBe(0);
	const visible = await priya.ok('GET', `/servers/${space.id}/messages/search?q=nobody`);
	expect(visible.total).toBe(1);

	// Only its author or a moderator tidies it.
	const rename = (who: typeof maren) =>
		who.call('PATCH', `/channels/${thread.id}/thread`, { name: 'Mine' });
	expect((await rename(priya)).status).toBe(403);
	expect((await rename(maren)).status).toBe(200);
	const list = await priya.ok('GET', `/servers/${space.id}/channels`);
	expect(list.map((c: { id: string }) => c.id)).not.toContain(thread.id);
});

test('followers hear about a thread, and quiet ones archive themselves', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const { lounge } = space.channels;
	const { id: message_id } = await say(teo, lounge, 'anyone up for a swap?');
	const thread = await maren.ok('POST', `/channels/${lounge}/threads`, {
		name: 'Swap',
		message_id
	});
	const push = await pushService();
	await teo.ok('POST', '/notifications/push', push.subscription);
	const titles = () => push.received.map((m) => m.title);

	await say(maren, thread.id, 'me');
	await expect.poll(titles).toEqual(['Maren in #Swap']);
	await teo.ok('PUT', '/notifications/level', { target: thread.id, level: 'none' });
	await say(maren, thread.id, `<@${teo.did}> still there?`);
	await new Promise((done) => setTimeout(done, 1000));
	expect(titles()).toHaveLength(1);
	push.close();

	const active = () => teo.ok('GET', `/servers/${space.id}/threads`);
	expect(await active()).toHaveLength(1);
	const days = (Date.parse((await active())[0].active_until) - Date.now()) / 86_400_000;
	expect(Math.round(days)).toBe(7);
	await sql(`UPDATE ${thread.id} SET active_until = time::now() - 1s`);
	expect(await active()).toEqual([]);
	const archived = await teo.ok('GET', `/channels/${lounge}/threads?archived=true`);
	expect(archived.items.map((t: { name: string }) => t.name)).toEqual(['Swap']);
	await teo.ok('PATCH', `/channels/${thread.id}/thread`, { archived: false });
	expect(await active()).toHaveLength(1);
});
