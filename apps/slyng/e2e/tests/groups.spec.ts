import { expect, test } from '@playwright/test';
import { CALL_KEYS } from '../lib/call';
import { openDm, say, signUp, type Person } from '../lib/people';

async function befriend(a: Person, b: Person) {
	await a.ok('POST', '/users/@me/friends', { user_id: b.did });
	await b.ok('POST', `/users/@me/friends/${encodeURIComponent(a.did)}/accept`, {});
}

test('friends start a group, name it, talk and call', async ({ browser }) => {
	const people = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Priya')]);
	const [maren, teo, priya] = people;
	await befriend(maren, teo);
	await befriend(maren, priya);

	const [mine, theirs] = await Promise.all([maren.open(browser), teo.open(browser)]);
	await mine.getByRole('button', { name: 'New group' }).last().click();
	await mine.getByRole('checkbox', { name: 'Teo' }).check();
	await mine.getByRole('button', { name: 'Start group' }).click();
	await expect(mine.getByText('2 people')).toBeVisible();

	await mine.getByRole('button', { name: /2 people/ }).click();
	await mine.getByRole('textbox', { name: 'Name' }).fill('Saturday hike');
	await mine.getByRole('button', { name: 'Save' }).click();
	await mine.getByRole('button', { name: 'Add Priya' }).click();
	await expect(mine.getByRole('button', { name: 'Remove Priya' })).toBeVisible();
	await mine.screenshot({ path: test.info().outputPath('group.png') });
	await mine.keyboard.press('Escape');

	// It shows up for the others without a reload.
	await theirs.getByRole('link', { name: 'Saturday hike' }).click();
	await expect(theirs.getByText('3 people')).toBeVisible();
	const id = decodeURIComponent(theirs.url().split('/').pop()!);
	await say(priya, id, 'who brings the map?');
	await expect(mine.getByText('who brings the map?')).toBeVisible();
	await expect(theirs.getByText('who brings the map?')).toBeVisible();

	// Only who is connected hears of it.
	const connected = theirs
		.waitForEvent('websocket', (socket) => new URL(socket.url()).pathname.endsWith('/ws'))
		.then((socket) => socket.waitForEvent('framereceived'));
	await theirs.goto('/channels/@me/friends');
	await connected;
	await mine.getByRole('button', { name: 'Start call' }).click();
	await expect(mine.getByRole('button', { name: 'Leave call' })).toBeVisible();
	await theirs.getByRole('button', { name: 'Open' }).click();
	await theirs.getByRole('button', { name: 'Join call' }).click();
	await expect
		.poll(() =>
			theirs.evaluate(() => [...document.querySelectorAll('audio')].some((el) => el.srcObject))
		)
		.toBe(true);
	await theirs.screenshot({ path: test.info().outputPath('call.png') });

	// Taken out: the conversation, the call and further messages all stop.
	await maren.ok('DELETE', `/groups/${id}/members/${encodeURIComponent(teo.did)}`);
	await expect(theirs.getByText('You are no longer in this group')).toBeVisible();
	await expect(theirs).toHaveURL(/\/channels\/@me$/);
	expect((await teo.call('GET', `/channels/${id}/messages`)).status).toBeGreaterThanOrEqual(403);
	expect((await teo.call('POST', '/voice/token', { channel_id: id, ...CALL_KEYS })).status).toBe(
		403
	);
});

test('groups respect friendship, blocks and direct message settings', async () => {
	const people = await Promise.all(['Maren', 'Teo', 'Priya', 'Sam'].map((n) => signUp(n)));
	const [maren, teo, priya, sam] = people;
	await befriend(maren, teo);
	await befriend(maren, priya);
	await befriend(teo, sam);
	const start = (who: Person, ...others: Person[]) =>
		who.call('POST', '/groups', { user_ids: others.map((o) => o.did) });

	expect((await start(maren, sam)).status).toBe(403);

	// Priya blocked Teo, so nobody can put them together.
	await priya.ok('POST', '/users/@me/blocklist', { user_id: teo.did });
	expect((await start(maren, teo, priya)).status).toBe(403);

	const { body: group } = await start(maren, teo);
	const members = `/groups/${group.id}/members`;
	expect((await maren.call('POST', members, { user_id: priya.did })).status).toBe(403);
	expect((await sam.call('POST', members, { user_id: sam.did })).status).toBe(404);
	expect((await sam.call('PATCH', `/groups/${group.id}`, { name: 'Mine' })).status).toBe(404);

	await teo.ok('POST', members, { user_id: sam.did });
	const remove = (who: Person, whom: Person) =>
		who.call('DELETE', `${members}/${encodeURIComponent(whom.did)}`);
	expect((await remove(teo, sam)).status).toBe(403);

	// Whoever has been there longest takes over when the owner leaves.
	expect((await remove(maren, maren)).status).toBe(200);
	expect((await remove(teo, sam)).status).toBe(200);
});

test('someone you blocked cannot call you', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const channel_id = await openDm(maren, teo);
	expect((await teo.call('POST', '/voice/token', { channel_id, ...CALL_KEYS })).status).toBe(201);
	await maren.ok('POST', '/users/@me/blocklist', { user_id: teo.did });
	expect((await teo.call('POST', '/voice/token', { channel_id, ...CALL_KEYS })).status).toBe(403);
});
