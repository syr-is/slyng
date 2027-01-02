import { expect, test, type Page } from '@playwright/test';
import { Permissions } from '@slyng/types';
import { makeGrpcBot } from '../lib/bot';
import { signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';

const enc = encodeURIComponent;
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const LIST = '/explore?tab=servers';
const search = (page: Page, text: string) => page.getByPlaceholder('Search servers').fill(text);
const mark = () => Math.random().toString(36).slice(2, 10);

async function makeListed(owner: Person, name: string, more: object = {}) {
	const { id } = await owner.ok('POST', '/servers', { name, description: `All about ${name}` });
	await owner.ok('PATCH', `/servers/${id}/listing`, { listed: true, ...more });
	return { id: id as string, path: `/servers/${id}` };
}
const invite = async (owner: Person, path: string, body: object = {}) =>
	(await owner.ok('POST', `${path}/invites`, body)).code as string;
const isIn = async (who: Person, id: string) =>
	(await who.ok('GET', '/servers/@me')).some((s: { id: string }) => s.id === id);

test('someone lists a server, and others find it and join with one press', async ({ browser }) => {
	const [maren, teo, admin] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Ada')]);
	await sql(`UPDATE local_account SET role = 'ADMIN' WHERE did = '${admin.did}'`);
	const id = mark();
	const name = `Kettle ${id}`;
	const { id: server } = await maren.ok('POST', '/servers', { name });
	const path = `/servers/${server}`;

	// Nobody can tell that it is there before it is listed.
	const missing = await teo.call('POST', '/servers/server:nothing/join');
	const hidden = await teo.call('POST', `${path}/join`);
	expect([hidden.status, hidden.body]).toEqual([404, missing.body]);
	expect((await maren.call('PATCH', `${path}/listing`, { listed: true })).status).toBe(400);
	expect((await teo.call('GET', `${path}/listing`)).status).toBe(403);
	await maren.ok('PATCH', path, { description: 'For tea and the people who make it' });

	const his = await teo.open(browser, LIST, phone);
	await search(his, id);
	await expect(his.getByText('No servers found')).toBeVisible();
	const hers = await maren.open(browser, `/channels/${enc(server)}/settings?tab=discovery`);
	await hers.getByRole('switch', { name: /Show in the public list/ }).click();
	await hers.getByLabel('Tags').fill(`Tea${id}, cups`);
	await hers.getByRole('button', { name: 'Save changes' }).click();
	// It turns up without a reload.
	await expect(his.getByRole('heading', { name })).toBeVisible();
	await his.screenshot({ path: test.info().outputPath('phone.png') });
	const overflow = await his.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
	await his.getByRole('button', { name: `#tea${id}`, exact: true }).click();
	await expect(his.getByRole('button', { name: `Stop filtering by #tea${id}` })).toBeVisible();

	await his.getByRole('button', { name: `Join ${name}` }).click();
	await expect(his).toHaveURL(new RegExp(enc(server)));
	expect(await isIn(teo, server)).toBe(true);
	expect(await teo.ok('POST', `${path}/join`)).toMatchObject({ already_member: true });
	const { items } = await teo.ok('GET', `/servers/listed?tag=tea${id}`);
	expect(items).toMatchObject([{ id: server, member_count: 2, standing: 'member' }]);

	// How it lets people in is not for its members.
	const seen = await teo.ok('GET', path);
	for (const key of ['listed', 'tags', 'list_blocked', 'applications', 'questions']) {
		expect(seen).not.toHaveProperty(key);
	}
	expect((await maren.call('PATCH', path, { description: '' })).status).toBe(400);

	// An admin takes it off, and it can't come back by itself.
	expect((await teo.call('DELETE', `${path}/listing`)).status).toBe(403);
	expect((await teo.call('GET', '/servers/listed?blocked=true')).status).toBe(403);
	const page = await admin.open(browser, LIST);
	await search(page, id);
	await page.getByRole('button', { name: `Take ${name} off the list` }).click();
	await page.getByRole('button', { name: 'Take off', exact: true }).click();
	await expect(page.getByRole('heading', { name })).toHaveCount(0);
	await expect(hers.getByText('An admin of this site took it off the list.')).toBeVisible();
	expect((await maren.call('PATCH', `${path}/listing`, { listed: true })).status).toBe(403);
	await admin.ok('POST', `${path}/listing`);
	await maren.ok('PATCH', `${path}/listing`, { listed: true });
});

test('someone applies from the list and is accepted, live on both sides', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const name = `Guild ${mark()}`;
	const { id, path } = await makeListed(maren, name, {
		applications: true,
		questions: ['Why us?', 'Which tea?']
	});

	const hers = await maren.open(browser, `/channels/${enc(id)}/settings?tab=applications`);
	await expect(hers.getByText('Nobody is waiting')).toBeVisible();
	const his = await teo.open(browser, LIST);
	await search(his, name);
	await his.getByRole('button', { name: `Apply to join ${name}` }).click();
	await his.getByLabel('Why us?').fill('I like kettles');
	await his.getByRole('button', { name: 'Send application' }).click();
	await expect(his.getByText('Write an answer')).toBeVisible();
	await his.getByLabel('Which tea?').fill('Green');
	await his.getByRole('button', { name: 'Send application' }).click();
	await expect(his.getByText('Waiting for approval')).toBeVisible();

	// Taken back and sent again.
	await his.getByRole('button', { name: `Withdraw your application to ${name}` }).click();
	await expect(his.getByRole('button', { name: `Apply to join ${name}` })).toBeVisible();
	await teo.ok('POST', `${path}/applications`, { answers: ['I like kettles', 'Green'] });
	await expect(his.getByText('Waiting for approval')).toBeVisible();

	await expect(hers.getByText('I like kettles')).toBeVisible();
	expect(await isIn(teo, id)).toBe(false);
	await hers.getByRole('button', { name: 'Accept Teo' }).click();
	await expect(hers.getByText('Nobody is waiting')).toBeVisible();
	await expect(his.getByText(`${name} accepted your application`)).toBeVisible();
	await expect(his.getByRole('button', { name: `Open ${name}` })).toBeVisible();
	expect(await isIn(teo, id)).toBe(true);
	expect(JSON.stringify(await teo.ok('GET', '/users/@me/applications'))).not.toContain(maren.did);
	const log = await maren.ok('GET', `${path}/audit-log?action=application_accept`);
	expect(log.items).toMatchObject([{ actor_id: maren.did, target_user_id: teo.did }]);
});

test('an invite leads to the questions too, and a no holds for a week', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const name = `Workshop ${mark()}`;
	const { id, path } = await makeListed(maren, name, {
		listed: false,
		applications: true,
		questions: ['Why us?']
	});
	const code = await invite(maren, path, { max_uses: 1 });
	const uses = async () => (await maren.ok('GET', `${path}/invites`)).items[0].uses;

	const his = await teo.open(browser, `/invite/${code}`);
	await his.getByRole('button', { name: `Apply to join ${name}` }).click();
	await his.getByLabel('Why us?').fill('I have a hammer');
	await his.getByRole('button', { name: 'Send application' }).click();
	await expect(his.getByText('Waiting for approval')).toBeVisible();
	expect(await uses()).toBe(0);

	const hers = await maren.open(browser, `/channels/${enc(id)}/settings?tab=applications`);
	await hers.getByRole('button', { name: 'Decline Teo' }).click();
	await hers.getByLabel(/Reason/).fill('We are full');
	await hers.getByRole('button', { name: 'Decline', exact: true }).click();
	await expect(his.getByText(/You can apply again on/)).toBeVisible({ timeout: 15_000 });
	await expect(his.getByText('They wrote: We are full')).toBeVisible();
	const again = { answers: ['Please'], invite_code: code };
	const early = await teo.call('POST', `${path}/applications`, again);
	expect([early.status, early.body.message]).toEqual([
		403,
		expect.stringContaining('You can apply again on')
	]);

	await sql(
		`UPDATE server_application SET decided_at = time::now() - 8d WHERE user_id = '${teo.did}'`
	);
	const sent = await teo.ok('POST', `${path}/applications`, again);
	await maren.ok('POST', `${path}/applications/${sent.id}/answer`, { action: 'accept' });
	expect([await isIn(teo, id), await uses()]).toEqual([true, 1]);
});

test('there is no way around applying', async () => {
	const [maren, teo, wick] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Wick')]);
	const name = `Vault ${mark()}`;
	const { id, path } = await makeListed(maren, name);
	// Made before people had to apply, and for exactly this person.
	const codes = [
		await invite(maren, path),
		await invite(maren, path, { target_kind: 'did', target_value: teo.did })
	];
	await maren.ok('PATCH', `${path}/listing`, { applications: true, questions: ['Why?'] });
	for (const code of codes) {
		const refused = await teo.call('POST', `/invites/${code}`, {});
		expect([refused.status, refused.body]).toEqual([
			403,
			expect.objectContaining({
				message: expect.stringContaining('You have to apply'),
				application_required: true,
				questions: ['Why?']
			})
		]);
	}
	expect(await teo.ok('GET', `/invites/${codes[0]}`)).toMatchObject({
		application_required: true,
		questions: ['Why?']
	});
	expect(await teo.ok('POST', `${path}/join`)).toMatchObject({ application_required: true });
	expect(await isIn(teo, id)).toBe(false);

	const answers = { answers: ['Because'] };
	expect((await teo.call('POST', `${path}/applications`, { answers: [] })).status).toBe(400);
	expect((await teo.call('POST', `${path}/applications`, { answers: [' '] })).status).toBe(400);
	const both = await Promise.all([
		teo.call('POST', `${path}/applications`, answers),
		teo.call('POST', `${path}/applications`, answers)
	]);
	expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
	const application = both.find((r) => r.status === 201)?.body;
	const answer = `${path}/applications/${application.id}/answer`;
	expect((await teo.call('POST', answer, { action: 'accept' })).status).toBe(403);
	expect((await teo.call('GET', `${path}/applications`)).status).toBe(403);

	// Members need the permission for it.
	const bot = await makeGrpcBot(maren);
	await maren.ok('POST', `${path}/bots`, { did: bot.did });
	const his = await wick.ok('POST', `${path}/applications`, answers);
	await maren.ok('POST', `${path}/applications/${his.id}/answer`, { action: 'accept' });
	const refused = await wick.call('POST', answer, { action: 'accept' });
	expect([refused.status, refused.body.missing]).toEqual([403, 'REVIEW_APPLICATIONS']);
	const role = await maren.ok('POST', `${path}/roles`, {
		name: 'Door',
		permissions: Permissions.REVIEW_APPLICATIONS.toString()
	});
	await maren.ok('POST', `${path}/members/${enc(wick.did)}/roles/${role.id}`);
	const accepted = await Promise.all([
		wick.call('POST', answer, { action: 'accept' }),
		maren.call('POST', answer, { action: 'accept' })
	]);
	expect(accepted.map((r) => r.status).sort()).toEqual([200, 409]);
	// Maren, the bot, Wick and Teo.
	expect((await maren.ok('GET', path)).member_count).toBe(4);

	// A ban ends what is open, and nothing gets past it.
	const nia = await signUp('Nia');
	await nia.ok('POST', `${path}/applications`, answers);
	await maren.ok('POST', `${path}/bans`, { user_id: nia.did });
	expect((await maren.ok('GET', `${path}/applications?status=open`)).total).toBe(0);
	expect((await nia.call('POST', `${path}/applications`, answers)).status).toBe(403);
	expect((await nia.call('POST', `${path}/join`)).status).toBe(403);
	await maren.ok('PATCH', `${path}/listing`, { applications: false });
	expect((await nia.call('POST', `${path}/join`)).status).toBe(403);
	bot.close();
});
