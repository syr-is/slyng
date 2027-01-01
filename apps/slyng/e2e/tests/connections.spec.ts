import { expect, test } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { makeGrpcBot } from '../lib/bot';
import { allowMoves, makeAdmin, move, signUpBefore } from '../lib/older';
import { makeServer, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';
import { makeExport, openZip, saveExport } from '../lib/transfers';
import { row, send } from '../lib/ui';

// One of these changes who may move for the whole site.
test.describe.configure({ mode: 'default' });

/**
 * A grant as the site stores it. Nobody signed this one, so it can be listed
 * and ended, but not used.
 */
async function give(who: Person, bot: string, abilities: string[], servers: string[] | null) {
	const [[site]] = await sql(`SELECT public_key FROM delegated_key WHERE did = '${who.did}'`);
	const grant_id = randomBytes(32).toString('base64url');
	const row = {
		grant_id,
		key: `z6Mk${randomBytes(8).toString('hex')}`,
		did: who.did,
		bot_did: bot,
		holder_kind: 'bot',
		statement: {
			type: 'syr.grant/0.1',
			did: who.did,
			issuer: site.public_key,
			...(servers && { servers }),
			abilities,
			issued_at: new Date().toISOString(),
			expires_at: null
		}
	};
	await sql(`CREATE key_grant CONTENT ${JSON.stringify(row)};
		UPDATE key_grant SET created_at = time::now() WHERE grant_id = '${grant_id}';
		DELETE connection WHERE did = '${who.did}' AND bot_did = '${bot}';
		CREATE connection SET did = '${who.did}', bot_did = '${bot}', kind = 'bot', identity = 'site',
			needs_grant = true, created_at = time::now(), updated_at = time::now();`);
	return grant_id;
}
const grantsOf = async (did: string) =>
	(await sql(`SELECT * FROM key_grant WHERE did = '${did}' ORDER BY created_at`))[0];

test('settings list what bots may do, and removing one ends it at once', async ({ browser }) => {
	const maren = await signUp('Maren');
	const bot = await makeGrpcBot(maren);
	const space = await makeServer(maren);

	const page = await maren.open(browser, '/settings');
	await page.getByRole('button', { name: 'Connections' }).click();
	await expect(page.getByText('None. When you let a bot act for you')).toBeVisible();

	await give(maren, bot.did, ['messages.send', 'members.moderate'], [space.id]);
	const second = await give(maren, bot.did, ['servers.read'], null);
	await page.reload();
	await page.getByRole('button', { name: 'Connections' }).click();
	const entry = page.getByTestId('connection');
	await expect(entry).toContainText('Helper');
	await expect(entry).toContainText('Time out, kick and ban members');
	await expect(entry).toContainText('In Tuesday Repair Club · Until you remove it');
	await page.screenshot({ path: test.info().outputPath('list.png') });

	// One of the two, and the list follows by itself.
	await entry.getByRole('button', { name: 'End this' }).first().click();
	await expect(entry.getByRole('button', { name: 'End this' })).toHaveCount(0);
	// A browser that was reloaded early replaces its own.
	const ended = (await grantsOf(maren.did)).filter(
		(g: any) => g.holder_kind === 'bot' && g.end_reason
	);
	expect(ended).toHaveLength(1);
	expect((await maren.call('DELETE', `/connections/grants/${ended[0].grant_id}`)).status).toBe(404);

	const stranger = await signUp('Sam');
	const [{ id }] = await maren.ok('GET', '/connections');
	const path = `/connections/${encodeURIComponent(id)}`;
	expect((await stranger.call('DELETE', path)).status).toBe(404);
	expect((await stranger.call('DELETE', `/connections/grants/${second}`)).status).toBe(404);

	await entry.getByRole('button', { name: 'Remove Helper' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
	await expect(page.getByText('None. When you let a bot act for you')).toBeVisible();
	// Her own browser has one as well, which this has nothing to do with.
	const given = (await grantsOf(maren.did)).filter((g: any) => g.holder_kind === 'bot');
	expect(given.map((g: any) => g.end_reason)).toEqual(['removed', 'removed']);
	// Each has a statement that says so, signed with the site's key for her.
	const [signed] = await sql(`SELECT * FROM key_revocation WHERE did = '${maren.did}'`);
	expect(signed.map((r: any) => r.statement.mode)).toEqual(['ended', 'ended']);
	expect(signed[0].statement.signature).toMatch(/^z/);
});

test('grants end with the server they are for, with the bot, and with a new ID', async () => {
	const [admin, maren] = await Promise.all([signUp('Ada'), signUpBefore('Maren')]);
	const [bot, other] = [await makeGrpcBot(admin), await makeGrpcBot(admin, 'Other')];
	const space = await makeServer(maren);
	await give(maren, other.did, ['servers.read'], null);
	const server = await give(maren, bot.did, ['messages.send'], [space.id]);
	await give(maren, bot.did, ['servers.read'], null);
	const reasons = async (did = maren.did) =>
		(await grantsOf(did)).map((g: any) => g.end_reason ?? null);

	await maren.ok('DELETE', `/servers/${space.id}`);
	await expect.poll(() => reasons()).toEqual([null, 'bot_removed', null]);
	expect((await maren.call('DELETE', `/connections/grants/${server}`)).status).toBe(404);
	await admin.ok('DELETE', `/bots/${encodeURIComponent(other.did)}`, admin.sure);
	expect(await reasons()).toEqual(['bot_deleted', 'bot_removed', null]);
	expect(await maren.ok('GET', '/connections')).toHaveLength(1);

	await allowMoves(await makeAdmin(admin), 'everyone');
	const moved = await move(maren);
	await allowMoves(admin, 'off');
	expect(await reasons(moved.did)).toEqual(['bot_deleted', 'bot_removed', 'moved']);
	expect(await moved.ok('GET', '/connections')).toEqual([]);
	const revocations = `SELECT * FROM key_revocation WHERE did = '${moved.did}'`;
	await expect.poll(async () => (await sql(revocations))[0].length).toBe(3);
});

test('an export has them, and deleting the account leaves nothing', async () => {
	const maren = await signUp('Maren');
	const bot = await makeGrpcBot(await signUp('Ada'));
	await give(maren, bot.did, ['servers.read'], null);
	await makeExport(maren);
	const file = test.info().outputPath('export.zip');
	await saveExport(maren, file);
	const said = openZip(file).json('connections.json');
	expect(said.connections).toMatchObject([{ kind: 'bot', bot_did: bot.did, identity: 'site' }]);
	expect(said.grants).toMatchObject([{ type: 'syr.grant/0.1', did: maren.did }]);
	expect(said.revocations).toEqual([]);

	await maren.ok('POST', '/account/deletion', { password: maren.password, delete_messages: false });
	for (const table of ['key_grant', 'key_revocation', 'connection']) {
		expect((await sql(`SELECT * FROM ${table} WHERE did = '${maren.did}'`))[0]).toEqual([]);
	}
});

test('a server can turn off bots that act for its members', async ({ browser }) => {
	const maren = await signUp('Maren');
	const space = await makeServer(maren);
	const allowed = async () =>
		(await maren.ok('GET', `/servers/${space.id}`)).bots_for_members ?? true;
	expect(await allowed()).toBe(true);
	const page = await maren.open(browser, `/channels/${space.id}/settings`);
	const name = page.getByLabel('Server Name');
	await name.fill('Wednesday Club');
	await page.getByRole('switch', { name: /Bots may act for members/ }).click();
	await expect.poll(allowed).toBe(false);
	// What was being typed is still there.
	await expect(name).toHaveValue('Wednesday Club');
});

test('with a new ID the app makes a new key, and older signatures stay good', async ({
	browser
}) => {
	const [admin, maren] = await Promise.all([signUp('Ada'), signUpBefore('Maren')]);
	const space = await makeServer(maren);
	const page = await maren.open(browser, space.url('lounge'));
	const live = async (did: string) =>
		(await grantsOf(did)).filter((g: any) => !g.end_reason && g.holder_kind === 'device').length;
	await expect.poll(() => live(maren.did)).toBe(1);
	await send(page, 'From before');
	await expect(row(page, 'From before')).toBeVisible();

	await allowMoves(await makeAdmin(admin), 'everyone');
	const moved = await move(maren);
	await allowMoves(admin, 'off');
	await expect.poll(() => live(moved.did)).toBe(1);
	const signed = async (text: string) => {
		const path = `/channels/${space.channels.lounge}/messages`;
		const all = await moved.ok('GET', path);
		// The latest, as it may have been sent more than once.
		const { id } = all.filter((m: any) => m.content === text).at(-1);
		return (await moved.ok('GET', `${path}/${id}/signature`)).signature;
	};
	await expect(async () => {
		await send(page, 'From after');
		expect(await signed('From after')).toMatchObject({
			did: moved.did,
			signed_by: 'device',
			result: 'verified'
		});
	}).toPass();
	expect(await signed('From before')).toMatchObject({
		did: moved.did,
		signed_by: 'device',
		result: 'verified'
	});
});
