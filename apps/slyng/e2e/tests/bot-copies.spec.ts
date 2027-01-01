import { expect, test } from '@playwright/test';
import { looks, shots } from '../lib/looks';
import { signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';

const enc = encodeURIComponent;
const at = (did: string, more = '') => `/bots/${enc(did)}${more}`;

/** A team with an admin and a developer, its bot, and a sandbox with other settings. */
async function setUp() {
	const names = ['Maren', 'Teo', 'Ines'];
	const [maren, teo, ines] = await Promise.all(names.map((name) => signUp(name)));
	const { id } = await maren.ok('POST', '/bot-teams', { name: 'Night Owls' });
	for (const [who, role] of [
		[teo, 'developer'],
		[ines, 'admin']
	] as const) {
		const invited = { username: who.username, role, ...maren.sure };
		await maren.ok('POST', `/bot-teams/${enc(id)}/members`, invited);
		const [{ id: invitation }] = await who.ok('GET', '/bot-invitations');
		await who.ok('POST', `/bot-invitations/${enc(invitation)}/accept`);
	}
	const { bot } = await maren.ok('POST', '/bots', {
		username: `score_${crypto.randomUUID().slice(0, 8)}`,
		display_name: 'Scorekeeper',
		team_id: id
	});
	const sandbox = await teo.ok('POST', at(bot.did, '/sandboxes'), { name: 'Staging' });
	await teo.ok('PATCH', at(sandbox.did), {
		display_name: 'Scorekeeper 2',
		description: 'Keeps score for every club',
		install_permissions: '1',
		dashboard: { name: 'Scores', url: 'http://localhost:3000', surfaces: ['dm'] }
	});
	await teo.ok('PUT', at(sandbox.did, '/website'), {
		redirect_uris: ['https://scores.example/back', 'http://localhost:3000/back'],
		client_type: 'confidential',
		backchannel_logout_uri: null
	});
	return {
		maren,
		teo,
		ines,
		team: id as string,
		live: bot.did as string,
		trial: sandbox.did as string
	};
}
const comparison = (who: Person, to: string, from: string) =>
	who.ok('GET', at(to, `/copy?from=${enc(from)}`));
const rowsOf = async (did: string) =>
	sql(
		`SELECT * FROM bot WHERE did = '${did}'; SELECT * FROM bot_token WHERE bot_did = '${did}' ORDER BY id;
		 SELECT * FROM key_grant WHERE bot_did = '${did}'; SELECT * FROM bot_tester WHERE bot_did = '${did}';`
	);

test('a developer proposes, and an admin approves what they see', async ({ browser }) => {
	const { teo, ines, live, trial } = await setUp();
	const his = await teo.open(browser, `/developers/${enc(live)}?tab=copy`);
	await expect(his.getByRole('region', { name: 'Dashboard' })).toContainText("Can't be copied");
	await shots(his, 'copy');
	await his.getByRole('switch', { name: 'Sign-in addresses' }).check();
	await his.getByLabel('Note').fill('Ready for the weekend');
	await his.getByRole('button', { name: 'Propose' }).click();

	const hers = await ines.open(browser, `/developers/${enc(live)}?tab=copy`);
	const proposal = hers.getByRole('region', { name: 'Proposal of Teo' });
	await expect(proposal).toContainText('Ready for the weekend');
	await expect(proposal).toContainText('Name: Scorekeeper 2');
	await expect(his.getByRole('region', { name: 'Proposal of Teo' })).toBeVisible();
	await expect(his.getByRole('button', { name: 'Approve' })).toHaveCount(0);
	await shots(hers, 'proposal');

	// It changes while she reads it: her page follows, and says so.
	await teo.ok('PATCH', at(trial), { display_name: 'Umpire' });
	await expect(proposal).toContainText('Name: Umpire');
	await expect(proposal).toContainText('Something has changed since');
	await proposal.getByRole('button', { name: 'Approve' }).click();
	await expect(proposal).toHaveCount(0);
	await hers.getByText('Earlier proposals').click();
	await expect(hers.getByText('Approved by Ines')).toBeVisible();
	await looks(hers, 'decided');

	expect(await ines.ok('GET', at(live))).toMatchObject({
		display_name: 'Umpire',
		description: 'Keeps score for every club',
		install_permissions: '1',
		dashboard: null,
		is_public: false
	});
	// The address on somebody's computer stayed behind.
	const { website } = await ines.ok('GET', at(live, '/website'));
	expect(website.redirect_uris).toEqual(['https://scores.example/back']);
});

test('copying moves no secret, and nothing that nobody saw', async () => {
	const { maren, teo, ines, team, live, trial } = await setUp();
	await teo.ok('POST', at(trial, '/website/secrets'));
	await teo.ok('POST', at(trial, '/tokens'), { name: 'Laptop' });
	const [, before] = [await rowsOf(trial), await rowsOf(live)];

	const seen = await comparison(teo, live, trial);
	const parts = ['profile', 'permissions', 'website'];
	const wanted = { from: trial, parts, fingerprint: seen.fingerprint };
	expect((await teo.call('POST', at(live, '/copy'), wanted)).status).toBe(403);
	expect(
		(await ines.call('POST', at(live, '/copy'), { ...wanted, parts: ['dashboard'] })).status
	).toBe(400);
	await teo.ok('PATCH', at(trial), { display_name: 'Umpire' });
	expect((await ines.call('POST', at(live, '/copy'), wanted)).status).toBe(409);

	// Two admins at the same moment: one of them carries it out.
	const { fingerprint } = await comparison(teo, live, trial);
	const proposal = await teo.ok('POST', at(live, '/proposals'), { ...wanted, fingerprint });
	const answer = (who: Person, how: string) =>
		who.call('POST', at(live, `/proposals/${enc(proposal.id)}/${how}`), { fingerprint });
	expect((await answer(teo, 'approve')).status).toBe(403);
	const both = await Promise.all([answer(maren, 'approve'), answer(ines, 'approve')]);
	expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
	expect((await answer(ines, 'refuse')).status).toBe(409);

	const after = await rowsOf(live);
	expect(after[0][0].website.redirect_uris).toHaveLength(1);
	expect(after[0][0].website_secrets ?? null).toEqual(before[0][0].website_secrets ?? null);
	expect(after.slice(1)).toEqual(before.slice(1));
	// The same way back, into a new one.
	const fresh = await teo.ok('POST', at(live, '/sandboxes'), { name: 'Two', copy_from: trial });
	expect(fresh).toMatchObject({ display_name: 'Umpire', install_permissions: '1' });
	expect(fresh.dashboard.url).toBe('http://localhost:3000');
	const made = await rowsOf(fresh.did);
	expect(made[0][0].website.redirect_uris).toHaveLength(2);
	expect(made[0][0].website_secrets ?? null).toBeNull();
	expect(made.slice(1)).toEqual([[], [], []]);

	// Not from a bot of somebody else, nor another one of one's own.
	const other = await teo.ok('POST', '/bots', {
		username: `other_${crypto.randomUUID().slice(0, 8)}`,
		display_name: 'Other'
	});
	expect((await teo.call('GET', at(live, `/copy?from=${enc(other.bot.did)}`))).status).toBe(400);
	expect((await ines.call('GET', at(live, `/copy?from=${enc(other.bot.did)}`))).status).toBe(404);

	// What somebody proposed goes with them.
	await teo.ok('PATCH', at(trial), { display_name: 'Judge' });
	const next = await comparison(teo, live, trial);
	const last = { from: trial, parts: ['profile'], fingerprint: next.fingerprint };
	await teo.ok('POST', at(live, '/proposals'), last);
	await maren.ok('DELETE', `/bot-teams/${enc(team)}/members/${enc(teo.did)}`);
	const [{ state }] = await ines.ok('GET', at(live, '/proposals'));
	expect(state).toBe('withdrawn');

	// None of it, nor who sees it, says a secret.
	const told = JSON.stringify(await ines.ok('GET', `/bot-teams/${enc(team)}/activity`));
	expect(told).not.toMatch(/slyng_(live|sandbox)_/);
});
