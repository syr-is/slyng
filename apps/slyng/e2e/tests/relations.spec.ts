import { expect, test } from '@playwright/test';
import { makeServer, openDm, say, signUp, type Person } from '../lib/people';
import { row } from '../lib/ui';

const enc = encodeURIComponent;

async function befriend(a: Person, b: Person) {
	await a.ok('POST', '/users/@me/friends', { user_id: b.did });
	await b.ok('POST', `/users/@me/friends/${enc(a.did)}/accept`);
}
const follow = (a: Person, b: Person) => a.ok('POST', '/follows', { followed_did: b.did });
const follows = async (a: Person, b: Person) =>
	(await a.ok('GET', `/follows/check?did=${enc(b.did)}`)).data.following;
const lists = (who: Person) => who.ok('GET', '/users/@me/relation-lists');
const star = (who: Person, friend: Person) =>
	who.call('PUT', `/users/@me/close-friends/${enc(friend.did)}`);

test('friends, follows and close friends are apart from each other', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	expect((await star(maren, teo)).status).toBe(403);

	await befriend(maren, teo);
	expect(await follows(maren, teo)).toBe(false);
	await follow(maren, teo);
	expect((await star(maren, teo)).status).toBe(200);
	expect((await star(maren, teo)).status).toBe(200);
	expect((await lists(maren)).close_friends).toEqual([teo.did]);
	expect((await lists(teo)).close_friends).toEqual([]);

	await maren.ok('DELETE', `/follows?followed_did=${enc(teo.did)}`);
	expect((await maren.ok('GET', '/users/@me/relations')).friends).toEqual([teo.did]);
	await follow(maren, teo);
	await teo.ok('DELETE', `/users/@me/friends/${enc(maren.did)}`);
	expect((await lists(maren)).close_friends).toEqual([]);
	expect(await follows(maren, teo)).toBe(true);
});

test('a block counts both ways, and only who did it can undo it', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	await befriend(maren, teo);
	await Promise.all([follow(maren, teo), follow(teo, maren)]);
	await star(teo, maren);
	const dm = await openDm(maren, teo);
	const old = await say(teo, dm, 'see you there');
	const space = await makeServer(maren, [teo]);

	await maren.ok('POST', '/users/@me/blocklist', { user_id: teo.did });
	expect(await lists(teo)).toMatchObject({ blocked_by: [maren.did], close_friends: [] });
	expect((await teo.ok('GET', '/users/@me/blocked-by')).items).toMatchObject([
		{ blocker_id: maren.did }
	]);
	expect((await lists(maren)).blocked_by).toEqual([]);

	for (const [from, to] of [
		[maren, teo],
		[teo, maren]
	]) {
		expect(await follows(from, to)).toBe(false);
		const refused = await Promise.all([
			from.call('POST', '/follows', { followed_did: to.did }),
			from.call('POST', '/users/@me/friends', { user_id: to.did }),
			from.call('POST', `/channels/${dm}/messages`, { content: 'hi' }),
			from.call('POST', '/comments', {
				post_did: to.did,
				post_id: 'post',
				content: 'hi',
				visibility: 'public',
				status: 'completed'
			}),
			from.call('POST', '/reactions', {
				parent_type: 'post',
				parent_did: to.did,
				parent_id: 'post',
				kind: 'unicode',
				value: '👍'
			})
		]);
		for (const { status } of refused) expect([400, 403]).toContain(status);
	}
	const edit = { content: 'something else' };
	expect(
		(await teo.call('PATCH', `/channels/${dm}/messages/${old.id}`, edit)).status
	).toBeGreaterThanOrEqual(400);

	await say(teo, space.channels.lounge, `<@${maren.did}> hello?`);
	expect((await maren.ok('GET', '/users/@me/mentions')).items).toEqual([]);

	expect((await teo.call('DELETE', `/users/@me/blocklist/${enc(maren.did)}`)).status).toBe(400);
	await maren.ok('DELETE', `/users/@me/blocklist/${enc(teo.did)}`);
	expect((await lists(teo)).blocked_by).toEqual([]);
	await follow(teo, maren);
});

test('suggesting me to new people can be switched off', async () => {
	const maren = await signUp('Maren');
	expect((await maren.ok('GET', '/users/@me')).suggest_me).toBe(true);
	await maren.ok('PATCH', '/users/@me', { suggest_me: false });
	expect(await maren.ok('GET', '/users/@me')).toMatchObject({
		suggest_me: false,
		allow_dms: 'open'
	});
});

test('both see a block right away, each in their own list', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	await say(maren, space.channels.lounge, 'the kettle works again');
	await say(teo, space.channels.lounge, 'bring it on Tuesday');

	const [hers, his] = await Promise.all([
		maren.open(browser, '/channels/@me/blocked'),
		teo.open(browser, space.url('lounge'))
	]);
	const list = await teo.open(browser, '/channels/@me/blocked');
	await expect(hers.getByText("You haven't blocked anyone")).toBeVisible();
	await expect(list.getByText('Nobody blocked you')).toBeVisible();
	await expect(row(his, 'the kettle works again')).toBeVisible();

	await maren.ok('POST', '/users/@me/blocklist', { user_id: teo.did });
	const blocked = hers.getByRole('region', { name: 'Blocked', exact: true });
	await expect(blocked).toContainText('Teo');
	await expect(list.getByRole('region', { name: 'Blocked by' })).toContainText('Maren');
	await expect(list.getByRole('button', { name: 'Unblock' })).toHaveCount(0);
	await expect(his.getByText('the kettle works again')).toHaveCount(0);
	await expect(his.getByText('Blocked message')).toBeVisible();

	await blocked.getByRole('button', { name: 'Unblock' }).click();
	await expect(hers.getByText("You haven't blocked anyone")).toBeVisible();
	await expect(list.getByText('Nobody blocked you')).toBeVisible();
	await expect(row(his, 'the kettle works again')).toBeVisible();
});
