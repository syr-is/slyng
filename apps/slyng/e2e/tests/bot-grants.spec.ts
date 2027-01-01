import { Client, newBotKey, RowBuilder, type BotGrant, type GrantRequestOptions } from '@slyng/bot';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { BOT_PORT, WEB_URL } from '../lib/env';
import { makeServer, openDm, say, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';
import { confirmPassword, row, saveCodes } from '../lib/ui';

const clients: Client[] = [];
test.afterEach(() => {
	for (const client of clients.splice(0)) client.destroy();
});

/** A bot with a key of its own, written with the package. */
async function makeBot(owner: Person, name = 'Scorekeeper', key = newBotKey()) {
	const username = `scores_${crypto.randomUUID().slice(0, 8)}`;
	const { bot, token } = await owner.ok('POST', '/bots', { username, display_name: name });
	const client = new Client({ url: `http://localhost:${BOT_PORT}`, key });
	client.on('error', () => {});
	clients.push(client);
	const ready = new Promise<void>((done) => client.once('ready', () => done()));
	await client.login(token);
	await ready;
	return { client, did: bot.did as string, token };
}
/** The link is for where the site is, and the app runs on another port here. */
const inApp = (url: string) => WEB_URL + new URL(url).pathname;

async function allow(
	browser: Browser,
	who: Person,
	client: Client,
	options: Omit<GrantRequestOptions, 'person'>,
	sensitive: RegExp[] = []
): Promise<BotGrant> {
	const request = await client.requestGrant({ person: who.did, ...options });
	const answer = request.answer();
	const page = await who.open(browser, inApp(request.url));
	for (const name of sensitive) await page.getByRole('switch', { name }).click();
	await page.getByRole('button', { name: 'Allow' }).click();
	await expect(page.getByText('can now do what you chose')).toBeVisible();
	await page.context().close();
	return (await answer).grant!;
}
const shot = (page: Page, name: string) =>
	page.screenshot({ path: test.info().outputPath(`${name}.png`) });

test('someone lets a bot write for them, and everyone sees that it did', async ({ browser }) => {
	const [maren, ines] = await Promise.all([signUp('Maren'), signUp('Ines')]);
	const space = await makeServer(maren, [ines], [{ name: 'lounge' }, { name: 'scores' }]);
	const { client, did } = await makeBot(maren);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did });

	const request = await client.requestGrant({
		person: ines.did,
		abilities: [
			{ id: 'messages.send', why: 'To post your scores', required: true },
			{ id: 'reactions.*', why: 'To cheer for others' }
		]
	});
	const answer = request.answer();
	// Somebody else can't answer it.
	const other = await maren.open(browser, inApp(request.url));
	await expect(other.getByText('The bot asked somebody else')).toBeVisible();

	const asked = await ines.open(browser, inApp(request.url));
	await expect(asked.getByRole('heading', { name: 'Let Scorekeeper act for you?' })).toBeVisible();
	await expect(asked.getByText('To post your scores')).toBeVisible();
	await shot(asked, 'permission');
	await asked.getByRole('switch', { name: /React/i }).click();
	await asked.getByRole('button', { name: 'Allow' }).click();
	await expect(asked.getByText('Scorekeeper can now do what you chose')).toBeVisible();
	const grant = (await answer).grant!;
	expect(grant).toMatchObject({ did: ines.did, abilities: ['messages.send'], servers: null });

	const lounge = space.channels.lounge;
	await say(ines, lounge, 'Written by hand');
	const as = client.as(grant);
	const sent = await as.channels.send(lounge, 'Ines won 3 to 1');
	expect(sent).toMatchObject({ authorId: ines.did, viaBot: did });
	const page = await maren.open(browser, space.url('lounge'));
	await expect(row(page, 'Ines won 3 to 1').getByTestId('through-bot')).toHaveText(
		'through Scorekeeper'
	);
	await expect(row(page, 'Written by hand').getByTestId('through-bot')).toHaveCount(0);
	await shot(page, 'through');

	const better = await as.channels.edit(sent, 'Ines won 3 to 2');
	await expect(row(page, 'Ines won 3 to 2')).toContainText('(edited)');

	// Only what they said yes to, and only what the bot itself sent.
	await expect(as.channels.react(sent, '👍')).rejects.toMatchObject({
		grantCode: 'ability_missing'
	});
	const byHand = await say(ines, lounge, 'Mine');
	const mine = { id: byHand.id, channelId: lounge };
	await expect(as.channels.delete(mine)).rejects.toMatchObject({ grantCode: 'ability_missing' });
	await expect(as.servers.kick(space.id, maren.did)).rejects.toMatchObject({
		grantCode: 'ability_missing'
	});
	// Another edit came between, so this one is about text that isn't there anymore.
	await expect(as.channels.edit(sent, 'Ines lost')).rejects.toMatchObject({
		grantCode: 'action_invalid'
	});
	await as.channels.delete(better);
	await expect(row(page, 'Ines won 3 to 2')).toHaveCount(0);

	// The server turns it off, and then the person ends it.
	await maren.ok('PATCH', `/servers/${space.id}`, { bots_for_members: false });
	await expect(as.channels.send(lounge, 'Still here')).rejects.toMatchObject({
		grantCode: 'server_not_allowed'
	});
	await maren.ok('PATCH', `/servers/${space.id}`, { bots_for_members: true });
	const ended = new Promise((done) => client.once('grantEnded', done));
	await ines.ok('DELETE', `/connections/grants/${grant.id}`);
	expect(await ended).toEqual({ grantId: grant.id, code: 'grant_revoked' });
	await expect(as.channels.send(lounge, 'Still here')).rejects.toMatchObject({
		grantCode: 'grant_revoked'
	});
});

test('a refusal counts for an hour, and a question from chat opens in the app', async ({
	browser
}) => {
	const ines = await signUp('Ines');
	const { client, did } = await makeBot(await signUp('Ada'));
	const dm = await ines.ok('POST', '/users/@me/channels', { recipient_id: did });
	const request = await client.requestGrant({ person: ines.did, identity: 'private' });
	const answer = request.answer().catch((error: unknown) => error);
	const page = await ines.open(browser, `/channels/@me/${dm.id}`);
	await client.users.send(ines.did, {
		content: 'May I know you?',
		components: [new RowBuilder(request.button('Answer'))]
	});
	await page.getByRole('link', { name: /Answer/ }).click();
	await expect(page.getByRole('heading', { name: 'Let Scorekeeper know you?' })).toBeVisible();
	await page.getByRole('button', { name: 'Refuse' }).click();
	await expect(page.getByText('Scorekeeper gets nothing.')).toBeVisible();
	expect(await answer).toMatchObject({ name: 'GrantError', grantCode: 'request_refused' });
	await expect(client.requestGrant({ person: ines.did })).rejects.toMatchObject({
		grantCode: 'request_refused'
	});
});

test('the other person sees that a bot reads along before they write', async ({ browser }) => {
	const [ines, teo] = await Promise.all([signUp('Ines'), signUp('Teo')]);
	const { client } = await makeBot(await signUp('Ada'));
	const dm = await openDm(ines, teo);
	await say(ines, dm, 'Hello Teo');
	const page = await teo.open(browser, `/channels/@me/${dm}`);
	await expect(row(page, 'Hello Teo')).toBeVisible();
	await expect(page.getByTestId('conversation-bots')).toHaveCount(0);

	const grant = await allow(
		browser,
		ines,
		client,
		{ abilities: [{ id: 'dms.read', why: 'To remind you' }] },
		[/Read/]
	);
	await expect(page.getByTestId('conversation-bots')).toHaveText(
		'Ines lets Scorekeeper read what is written here.'
	);
	await shot(page, 'reads-along');
	const read = await client.as(grant).channels.fetchMessages(dm);
	expect(read.map((m) => m.content)).toEqual(['Hello Teo']);

	await ines.ok('DELETE', `/connections/grants/${grant.id}`);
	await expect(page.getByTestId('conversation-bots')).toHaveCount(0);
});

test('a creator makes the key in the browser, and only the public half is sent', async ({
	browser
}) => {
	const ada = await signUp('Ada');
	const username = `keys_${crypto.randomUUID().slice(0, 8)}`;
	const { bot, token } = await ada.ok('POST', '/bots', { username, display_name: 'Scorekeeper' });
	const page = await ada.open(browser, `/developers/${encodeURIComponent(bot.did)}?tab=key`);
	const bodies: string[] = [];
	page.on('request', (r) => void bodies.push(r.postData() ?? ''));
	await page.getByRole('button', { name: 'Create key' }).click();
	await confirmPassword(page, ada.password);
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText('slyng_key_');
	const key = await page.getByTestId('codes').innerText();
	expect(bodies.join()).toContain('syr.key-proof/0.1');
	expect(bodies.join()).not.toContain(key.slice('slyng_key_'.length));
	await shot(page, 'key');
	await saveCodes(page);
	const shown = page.getByTestId('bot-key');
	const first = await shown.innerText();

	const client = new Client({ url: `http://localhost:${BOT_PORT}`, key });
	clients.push(client);
	const ready = new Promise<void>((done) => client.once('ready', () => done()));
	await client.login(token);
	await ready;
	await client.requestGrant({ person: ada.did });

	await page.getByRole('button', { name: 'Replace' }).click();
	await page.getByRole('button', { name: 'Replace key' }).click();
	await confirmPassword(page, ada.password);
	await expect(dialog).toContainText('slyng_key_');
	await saveCodes(page);
	await expect(shown).not.toHaveText(first);
	await expect(client.requestGrant({ person: ada.did })).rejects.toMatchObject({ code: 'bad_key' });
});

test('what a bot did shows its key, and Remove in the settings stops it', async ({ browser }) => {
	const [maren, ines] = await Promise.all([signUp('Maren'), signUp('Ines')]);
	const space = await makeServer(ines, [maren]);
	const { client, did } = await makeBot(ines);
	await ines.ok('POST', `/servers/${space.id}/bots`, { did });
	const grant = await allow(
		browser,
		ines,
		client,
		{
			abilities: [
				{ id: 'messages.send', why: 'To post your scores' },
				{ id: 'members.moderate', why: 'To give cheaters a break' }
			]
		},
		[/Time out/]
	);
	const as = client.as(grant);
	const lounge = space.channels.lounge;
	const sent = await as.channels.send(lounge, 'Ines won 3 to 1');

	const page = await maren.open(browser, space.url('lounge'));
	const message = row(page, 'Ines won 3 to 1');
	await expect(message.getByTestId('through-bot')).toHaveText('through Scorekeeper');
	await message.hover();
	await message.getByTitle('Who signed this').click();
	const dialog = page.getByTestId('signature');
	await expect(dialog).toContainText(
		'Signed by Scorekeeper for Ines, and allowed to at that time.'
	);
	await expect(dialog.getByRole('row', { name: /^Scorekeeper's key/ })).toContainText(
		'Scorekeeper (bot)'
	);
	await shot(page, 'signed-by-bot');
	await page.keyboard.press('Escape');
	// Stored once, together with the message.
	const stored = `SELECT action_id, holder_kind, subject FROM signed_action WHERE bot_did = '${did}'`;
	expect((await sql(stored))[0]).toEqual([
		{ action_id: sent.actionId, holder_kind: 'bot', subject: sent.id }
	]);

	// Moderation has one action as well, and the audit log knows the bot.
	await as.servers.timeout(space.id, maren.did, 60_000, 'Cheated');
	const entries = `SELECT VALUE metadata FROM audit_log WHERE action = 'member_timeout'
		AND target_user_id = '${maren.did}'`;
	const [actions] = await sql(stored);
	expect(actions).toHaveLength(2);
	const timeout = actions.find((a: { action_id: string }) => a.action_id !== sent.actionId);
	expect((await sql(entries))[0]).toEqual([
		expect.objectContaining({ via_bot: did, action_id: timeout.action_id })
	]);

	// Written anew by herself it is hers, and the bot has no say in it.
	const other = await as.channels.send(lounge, 'Ines lost');
	await ines.ok('PATCH', `/channels/${lounge}/messages/${other.id}`, { content: 'I let her win' });
	const hers = row(page, 'I let her win');
	await expect(hers).toBeVisible();
	await expect(hers.getByTestId('through-bot')).toHaveCount(0);
	await expect(as.channels.delete(other)).rejects.toMatchObject({ grantCode: 'ability_missing' });

	const settings = await ines.open(browser, '/settings');
	await settings.getByRole('button', { name: 'Connections' }).click();
	await settings.getByRole('button', { name: 'Remove Scorekeeper' }).click();
	await settings.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
	await expect(settings.getByText('None. When you let a bot act for you')).toBeVisible();
	await expect(as.channels.send(lounge, 'Still here')).rejects.toMatchObject({
		grantCode: 'grant_revoked'
	});
	// What it did before stays good.
	await message.hover();
	await message.getByTitle('Who signed this').click();
	await expect(dialog).toContainText('Signed by Scorekeeper for Ines');
	await expect(dialog.getByRole('row', { name: /^Scorekeeper's key/ })).toContainText('after this');
});
