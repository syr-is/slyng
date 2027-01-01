import { expect, test } from '@playwright/test';
import { signUp, type Person } from '../lib/people';
import { looks, shots } from '../lib/looks';
import { sql } from '../lib/server';
import { confirmPassword } from '../lib/ui';

const enc = encodeURIComponent;
const makeBot = (owner: Person, more = {}) =>
	owner.ok('POST', '/bots', {
		username: `score_${crypto.randomUUID().slice(0, 8)}`,
		display_name: 'Scorekeeper',
		...more
	});
const team = (id: string, more = '') => `/bot-teams/${enc(id)}${more}`;

/** In the team once they have said yes. */
async function join(owner: Person, id: string, who: Person, role: string, bots?: string[]) {
	await owner.ok('POST', team(id, '/members'), {
		username: who.username,
		role,
		bots: bots ?? null,
		...owner.sure
	});
	const [invitation] = await who.ok('GET', '/bot-invitations');
	await who.ok('POST', `/bot-invitations/${enc(invitation.id)}/accept`);
}

test('two people make a bot together, and one is removed while looking', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const { bot } = await makeBot(maren);

	const hers = await maren.open(browser, '/developers');
	await hers.getByRole('button', { name: 'Make a team' }).click();
	await hers.getByLabel('Name', { exact: true }).fill('Night Owls');
	await hers.getByRole('button', { name: 'Make team' }).click();
	await expect(hers.getByRole('heading', { name: 'Members' })).toBeVisible();

	// Teo has the page open, and is asked before he is in it.
	const his = await teo.open(browser, '/developers');
	await expect(his.getByText('You have no bots.')).toBeVisible();
	await hers.getByRole('button', { name: 'Invite' }).click();
	await hers.getByLabel('Username').fill(teo.username);
	await hers.getByRole('radio', { name: /^Developer/ }).check();
	await looks(hers, 'invite');
	await hers.getByRole('dialog').getByRole('button', { name: 'Invite' }).click();
	await expect(hers.getByText('Invited as Developer')).toBeVisible();
	const invitations = his.getByRole('region', { name: 'Invitations' });
	await expect(invitations).toContainText('Maren invites you to the team Night Owls');
	expect(await teo.ok('GET', '/bot-teams')).toEqual([]);
	await shots(his, 'invited');
	await invitations.getByRole('button', { name: 'Accept' }).click();
	await expect(his.getByRole('region', { name: 'Night Owls' })).toContainText('No bots yet');
	await expect(hers.getByText('Invited as Developer')).toHaveCount(0);

	// Her own bot moves in, which wants her password.
	await hers.goto(`/developers/${enc(bot.did)}`);
	await hers.getByRole('button', { name: 'Move' }).click();
	await hers.getByRole('dialog').getByRole('button', { name: 'Move' }).click();
	await looks(hers, 'password');
	await confirmPassword(hers, 'not it');
	await expect(hers.getByRole('dialog', { name: 'Is it you?' })).toContainText('wrong');
	await confirmPassword(hers, maren.password);
	await expect(hers.getByRole('link', { name: 'Night Owls' })).toBeVisible();
	await shots(hers, 'bot-of-team');

	// It shows up for him at once. He sees which tokens there are, and can't make one.
	await his.getByRole('link', { name: /Scorekeeper/ }).click();
	await expect(his.getByLabel('Name', { exact: true })).toBeDisabled();
	await his.getByRole('button', { name: 'Tokens', exact: true }).click();
	await expect(his.getByText('Made by Maren')).toBeVisible();
	await expect(his.getByRole('button', { name: /Create|Revoke/ })).toHaveCount(0);
	const tokens = `/bots/${enc(bot.did)}/tokens`;
	expect((await teo.call('POST', tokens, { name: 'Mine', ...teo.sure })).status).toBe(403);
	expect(JSON.stringify(await teo.ok('GET', tokens))).not.toContain('slyng');

	// Removed while he looks at it.
	const [{ id }] = await maren.ok('GET', '/bot-teams');
	await hers.goto(`/developers/teams/${enc(id)}`);
	await shots(hers, 'members');
	await hers.getByRole('button', { name: 'Remove Teo' }).click();
	await hers.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
	await expect(his.getByText("This bot isn't yours, or it was deleted.")).toBeVisible();
	expect((await teo.call('GET', `/bots/${enc(bot.did)}`)).status).toBe(404);
	expect((await teo.call('GET', team(id))).status).toBe(404);

	await hers.getByRole('button', { name: 'Activity' }).click();
	await expect(hers.getByText('Maren removed Teo')).toBeVisible();
	await expect(hers.getByText('Teo joined the team')).toBeVisible();
	await shots(hers, 'activity');
	await hers.getByRole('button', { name: 'Settings', exact: true }).click();
	await shots(hers, 'team-settings');
	await hers.goto('/developers');
	await expect(hers.getByRole('region', { name: 'Night Owls' })).toContainText('Scorekeeper');
	await shots(hers, 'developers');
});

test('an admin of some bots gets nobody at the others', async () => {
	const names = ['Maren', 'Teo', 'Ines', 'Wick'];
	const [maren, teo, ines, wick] = await Promise.all(names.map((name) => signUp(name)));
	const { id } = await maren.ok('POST', '/bot-teams', { name: 'Night Owls' });
	const [mine, other] = await Promise.all([1, 2].map(() => makeBot(maren, { team_id: id })));
	await join(maren, id, teo, 'admin', [mine.bot.did]);
	await join(maren, id, ines, 'developer', [other.bot.did]);

	const invite = (bots: string[] | null) =>
		teo.call('POST', team(id, '/members'), { username: wick.username, role: 'developer', bots });
	expect((await invite(null)).status).toBe(403);
	expect((await invite([other.bot.did])).status).toBe(403);
	const his = team(id, `/members/${enc(ines.did)}`);
	expect((await teo.call('PATCH', his, { bots: [mine.bot.did] })).status).toBe(403);
	expect((await teo.call('DELETE', his)).status).toBe(403);
	expect(JSON.stringify(await teo.ok('GET', team(id, '/members')))).not.toContain(other.bot.did);

	// His own bot he may share, and can't make that more.
	expect((await invite([mine.bot.did])).status).toBe(201);
	const wicks = team(id, `/members/${enc(wick.did)}`);
	expect((await teo.call('PATCH', wicks, { bots: null })).status).toBe(403);

	// More bots for an admin is as much as making one.
	const teos = team(id, `/members/${enc(teo.did)}`);
	expect((await maren.call('PATCH', teos, { bots: null })).status).toBe(403);
	await maren.ok('PATCH', teos, { bots: null, ...maren.sure });

	// Whoever isn't an admin anymore has invited nobody.
	expect(await wick.ok('GET', '/bot-invitations')).toHaveLength(1);
	await maren.ok('PATCH', teos, { role: 'viewer' });
	expect(await wick.ok('GET', '/bot-invitations')).toEqual([]);
});

test('roles reach as far as they say, and a team keeps an owner', async () => {
	const names = ['Maren', 'Teo', 'Ines', 'Wick'];
	const [maren, teo, ines, wick] = await Promise.all(names.map((name) => signUp(name)));
	const { id } = await maren.ok('POST', '/bot-teams', { name: 'Night Owls' });
	const { bot } = await makeBot(maren, { team_id: id });
	const { bot: other } = await makeBot(maren, { team_id: id });
	const at = `/bots/${enc(bot.did)}`;
	await join(maren, id, teo, 'admin');
	await join(maren, id, ines, 'developer', [other.did]);

	// Only some of the bots.
	expect((await ines.ok('GET', '/bots')).map((b: { did: string }) => b.did)).toEqual([other.did]);
	expect((await ines.call('GET', at)).status).toBe(404);

	// An admin handles developers, and neither admins nor the team.
	const invite = (who: Person, role: string, sure = {}) =>
		who.call('POST', team(id, '/members'), { username: wick.username, role, ...sure });
	expect((await invite(ines, 'viewer')).status).toBe(403);
	expect((await invite(teo, 'admin', teo.sure)).status).toBe(403);
	const marens = team(id, `/members/${enc(maren.did)}`);
	expect((await teo.call('DELETE', marens)).status).toBe(403);
	expect((await teo.call('PATCH', marens, { role: 'viewer' })).status).toBe(403);
	expect((await teo.call('PATCH', team(id), { name: 'Mine' })).status).toBe(403);
	expect((await teo.call('DELETE', at, teo.sure)).status).toBe(403);
	expect((await teo.call('POST', `${at}/move`, { team_id: null, ...teo.sure })).status).toBe(403);
	// Somebody with a stolen session can't let themselves in as an admin.
	expect((await invite(maren, 'admin')).status).toBe(403);
	expect((await invite(teo, 'viewer')).status).toBe(201);

	// What Teo may do with Production, he made, and is marked once he is gone.
	await teo.ok('POST', `${at}/tokens`, { name: 'Kitchen', ...teo.sure });
	await maren.ok('DELETE', team(id, `/members/${enc(teo.did)}`));
	const tokens = await maren.ok('GET', `${at}/tokens`);
	expect(tokens).toMatchObject([
		{ name: 'First token', made_by: { name: 'Maren' } },
		{ name: 'Kitchen', made_by: { name: 'Teo' }, replace_now: true }
	]);
	expect(tokens[0].replace_now).toBeUndefined();
	// And whoever he had invited isn't anymore.
	expect(await wick.ok('GET', '/bot-invitations')).toEqual([]);

	// The last owner stays, also when two leave at the same moment.
	expect((await maren.call('POST', team(id, '/leave'))).status).toBe(409);
	expect(await maren.ok('GET', '/account/deletion')).toMatchObject({
		owned_teams: [{ name: 'Night Owls' }]
	});
	const gone = { password: maren.password, delete_messages: false };
	expect((await maren.call('POST', '/account/deletion', gone)).status).toBe(409);
	await join(maren, id, wick, 'owner');
	const left = await Promise.all([maren, wick].map((who) => who.call('POST', team(id, '/leave'))));
	expect(left.map(({ status }) => status).sort()).toEqual(
		[201, 409].map((s) => (s === 201 ? 200 : s))
	);
	const [owners] = await sql(
		`SELECT user_id FROM bot_team_member WHERE team_id = ${id} AND role = 'owner'`
	);
	expect(owners).toHaveLength(1);

	// A team with bots can't be deleted. Once they are gone, it can, with its people.
	const last = owners[0].user_id === maren.did ? maren : wick;
	expect((await last.call('DELETE', team(id), last.sure)).status).toBe(409);
	await last.ok('POST', `${at}/move`, { team_id: null, ...last.sure });
	await last.ok('DELETE', `/bots/${enc(other.did)}`, last.sure);
	await last.ok('DELETE', team(id), last.sure);
	expect((await sql(`SELECT * FROM bot_team_member WHERE team_id = ${id}`))[0]).toEqual([]);
	expect(await last.ok('GET', at)).toMatchObject({ team: null, role: 'owner' });
	// Somebody who isn't the last owner can delete their account.
	await ines.ok('POST', '/account/deletion', { password: ines.password, delete_messages: false });
});
