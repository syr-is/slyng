import { expect, test, type Page } from '@playwright/test';
import { makeGrpcBot } from '../lib/bot';
import { makeServer, signUp } from '../lib/people';
import { sql } from '../lib/server';

const enc = encodeURIComponent;
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const search = async (page: Page, text: string) => {
	await page.getByPlaceholder('Search bots').fill(text);
};

test('someone lists a bot, others find and add it, and an admin takes it off', async ({
	browser
}) => {
	const [maren, teo, admin] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Ada')]);
	await sql(`UPDATE local_account SET role = 'ADMIN' WHERE did = '${admin.did}'`);
	const mark = Date.now().toString(36);
	const name = `Kettle ${mark}`;
	const bot = await makeGrpcBot(maren, name);
	const path = `/bots/${enc(bot.did)}`;
	const listed = async (q: string, who = teo) =>
		(await who.ok('GET', `/bots/listed?q=${enc(q)}`)).items as { did: string }[];

	// Public has only ever meant the link.
	await maren.ok('PATCH', path, { is_public: true });
	expect(await listed(mark)).toEqual([]);
	expect((await maren.call('PATCH', path, { listed: true })).status).toBe(400);
	expect((await teo.call('PATCH', path, { listed: true })).status).toBe(404);

	const hers = await maren.open(browser, `/developers/${enc(bot.did)}?tab=install`);
	const listing = hers.getByRole('switch', { name: 'On the list of public bots' });
	await expect(listing).toBeDisabled();
	await maren.ok('PATCH', path, { description: 'Tells you when the tea is ready' });
	await expect(listing).toBeEnabled();

	const his = await teo.open(browser, '/bots', phone);
	await search(his, mark);
	await expect(his.getByText('No bots found')).toBeVisible();
	await listing.click();
	// It turns up without a reload.
	await expect(his.getByRole('heading', { name })).toBeVisible();
	await hers.screenshot({ path: test.info().outputPath('listing.png') });
	await search(his, 'TEA IS READY');
	await expect(his.getByRole('heading', { name })).toBeVisible();
	await expect(his.getByText(/By Maren/).first()).toBeVisible();
	await his.screenshot({ path: test.info().outputPath('phone.png') });
	const overflow = () =>
		his.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(await overflow()).toBeLessThanOrEqual(0);

	// The ones that are in more servers come first.
	const other = await makeGrpcBot(maren, `Aardvark ${mark}`);
	await maren.ok('PATCH', `/bots/${enc(other.did)}`, {
		is_public: true,
		description: 'Another one',
		listed: true
	});
	expect((await listed(mark)).map((b) => b.did)).toEqual([other.did, bot.did]);
	await makeServer(teo);
	await search(his, mark);
	await his.getByRole('link', { name: `Add ${name} to a server` }).click();
	await his.getByRole('button', { name: 'Add bot' }).click();
	await expect(his.getByText(`${name} is now in`)).toBeVisible();
	const now = await listed(mark);
	expect(now.map((b) => b.did)).toEqual([bot.did, other.did]);
	expect(now[0]).toMatchObject({ server_count: 1, owner_did: maren.did });
	expect(JSON.stringify(now)).not.toContain('Tuesday Repair Club');
	const second = await teo.ok('GET', `/bots/listed?q=${enc(mark)}&limit=1&offset=1`);
	expect([second.total, second.items.map((b: { did: string }) => b.did)]).toEqual([2, [other.did]]);

	expect((await teo.call('DELETE', `${path}/listing`)).status).toBe(403);
	expect((await teo.call('GET', '/bots/listed?blocked=true')).status).toBe(403);
	const page = await admin.open(browser, '/bots');
	await search(page, mark);
	await page.getByRole('button', { name: `Take ${name} off the list` }).click();
	await page.getByRole('button', { name: 'Take off', exact: true }).click();
	await expect(page.getByRole('heading', { name })).toHaveCount(0);
	await expect(hers.getByText('An admin of this site took it off the list.')).toBeVisible();
	await expect(listing).toBeDisabled();
	expect((await maren.call('PATCH', path, { listed: true })).status).toBe(403);
	expect((await listed(mark)).map((b) => b.did)).toEqual([other.did]);
	// Its link keeps working.
	expect((await teo.call('GET', `${path}/install`)).status).toBe(200);

	await page.getByLabel('Show').selectOption('true');
	await page.getByRole('button', { name: `Allow ${name} on the list again` }).click();
	await expect(listing).toBeEnabled();
	await expect(listing).not.toBeChecked();
	await listing.click();
	await expect.poll(async () => (await listed(mark)).length).toBe(2);

	// Off the list when it can't be found by its link any more, or is gone.
	expect((await maren.call('PATCH', path, { description: '' })).status).toBe(400);
	await maren.ok('PATCH', path, { is_public: false });
	await maren.ok('DELETE', `/bots/${enc(other.did)}`, maren.sure);
	expect(await listed(mark)).toEqual([]);
	bot.close();
	other.close();
});
