import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Permissions, type PermissionName } from '@slyng/types';
import { expect, test } from '@playwright/test';
import { makeGrpcBot, status } from '../lib/bot';
import { CALL_KEYS } from '../lib/call';
import { API_URL } from '../lib/env';
import {
	makeServer,
	openDm,
	say,
	signUp,
	type Person,
	type Reply,
	type Space
} from '../lib/people';
import { sql } from '../lib/server';
import { row, send } from '../lib/ui';

const enc = encodeURIComponent;
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const file = {
	url: 'https://example.com/plan.pdf',
	filename: 'plan.pdf',
	mime_type: 'application/pdf',
	size: 9
};

type Call = (method: string, path: string, body?: unknown) => Promise<Reply>;
const asBot =
	(token: string): Call =>
	async (method, path, body) => {
		const res = await fetch(`${API_URL}/api${path}`, {
			method,
			headers: { authorization: `Bot ${token}`, 'content-type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body)
		});
		return { status: res.status, body: (await res.json().catch(() => null)) as any };
	};

/** Give everyone in the server exactly these. */
async function setEveryone(owner: Person, space: Space, ...names: PermissionName[]) {
	const roles = await owner.ok('GET', `/servers/${space.id}/roles`);
	const { id } = roles.find((r: { is_default?: boolean }) => r.is_default);
	const permissions = names.reduce((all, name) => all | Permissions[name], 0n).toString();
	await owner.ok('PATCH', `/roles/${id}`, { permissions });
}

const ALL = Object.keys(Permissions) as PermissionName[];
const USUAL: PermissionName[] = [
	'READ_MESSAGES',
	'SEND_MESSAGES',
	'EMBED_LINKS',
	'ATTACH_FILES',
	'ADD_REACTIONS',
	'CONNECT',
	'SPEAK'
];
const without = (from: PermissionName[], ...left: PermissionName[]) =>
	from.filter((name) => !left.includes(name));

test('each permission is needed for what it is for, by people and bots, and named', async () => {
	const [maren, teo, wick] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Wick')]);
	const space = await makeServer(
		maren,
		[teo, wick],
		[{ name: 'lounge' }, { name: 'Workbench', type: 'voice' }]
	);
	const { lounge, Workbench } = space.channels;
	const bot = await makeGrpcBot(maren);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	const message = await say(maren, lounge, 'Hers');
	const invite = await maren.ok('POST', `/servers/${space.id}/invites`, {});

	const server = `/servers/${space.id}`;
	const channel = `/channels/${lounge}`;
	const member = `${server}/members/${enc(wick.did)}`;
	const poll = {
		question: 'When?',
		options: ['Now', 'Later'],
		multiple: false,
		anonymous: false,
		hours: 1
	};
	// None of these needs a second permission, so what is left out is what is named.
	const uses: Partial<Record<PermissionName, [string, string, unknown?]>> = {
		READ_MESSAGES: ['GET', `${channel}/messages`],
		SEND_MESSAGES: ['POST', `${channel}/messages`, { content: 'Hi' }],
		EMBED_LINKS: ['POST', `${channel}/messages`, { content: 'Hi', embeds: [{ title: 'Card' }] }],
		ATTACH_FILES: ['POST', `${channel}/messages`, { content: 'Hi', attachments: [file] }],
		ADD_REACTIONS: [
			'POST',
			`${channel}/messages/${message.id}/reactions`,
			{ kind: 'unicode', value: '🔧' }
		],
		CREATE_POLLS: ['POST', `${channel}/polls`, poll],
		CONNECT: ['POST', '/voice/token', { channel_id: Workbench, ...CALL_KEYS }],
		MANAGE_MESSAGES: ['POST', `${channel}/pins`, { message_id: message.id }],
		MANAGE_CHANNELS: ['GET', `${server}/webhooks`],
		MANAGE_ROLES: ['POST', `${server}/roles`, { name: 'Helpers', permissions: '0' }],
		CREATE_INVITES: ['POST', `${server}/invites`, {}],
		MANAGE_INVITES: ['PATCH', `${server}/invites/${invite.code}`, { label: 'Friends' }],
		REVIEW_APPLICATIONS: ['GET', `${server}/applications`],
		VIEW_AUDIT_LOG: ['GET', `${server}/audit-log`],
		VIEW_TRASH: ['GET', `${server}/trash/messages`],
		MANAGE_SERVER: ['PATCH', server, { name: 'Tuesday Repair Club' }]
	};
	// Everyone holds the same role here, so these are refused later on, but not for the permission.
	const above: Partial<Record<PermissionName, [string, string, unknown?]>> = {
		MUTE_MEMBERS: ['PUT', `${member}/mute`],
		DEAFEN_MEMBERS: ['PUT', `${member}/deafen`],
		TIMEOUT_MEMBERS: ['PUT', `${member}/timeout`, { seconds: 60 }],
		KICK_MEMBERS: ['DELETE', member],
		BAN_MEMBERS: ['POST', `${server}/bans`, { user_id: wick.did }],
		HARD_DELETE: ['DELETE', `${channel}/messages/${message.id}/hard`]
	};
	// The API has nothing for bots there.
	const peopleOnly = ['MANAGE_CHANNELS', 'VIEW_TRASH', 'HARD_DELETE', 'MANAGE_SERVER'];
	// Only bots send embeds. What people need this one for has a test of its own.
	const skipped = (who: string, name: string) =>
		who === 'a bot' ? peopleOnly.includes(name) : name === 'EMBED_LINKS';
	const callers: [string, Call][] = [
		['a person', (...args) => teo.call(...args)],
		['a bot', asBot(bot.token)]
	];

	for (const [name, [method, path, body]] of [
		...Object.entries(uses),
		...Object.entries(above)
	] as [PermissionName, [string, string, unknown?]][]) {
		await setEveryone(maren, space, ...without(ALL, 'ADMINISTRATOR', name));
		for (const [who, call] of callers) {
			if (skipped(who, name)) continue;
			const refused = await call(method, path, body);
			expect([refused.status, refused.body.missing], `${who} without ${name}`).toEqual([403, name]);
		}
		await setEveryone(maren, space, 'READ_MESSAGES', 'SEND_MESSAGES', name);
		for (const [who, call] of callers) {
			if (skipped(who, name)) continue;
			const allowed = await call(method, path, body);
			expect(allowed.body?.missing, `${who} with ${name}`).toBeUndefined();
			if (name in uses)
				expect(allowed.status, `${who} with ${name}: ${JSON.stringify(allowed.body)}`).toBeLessThan(
					300
				);
			if (name === 'ADD_REACTIONS') await call('DELETE', path, body);
		}
	}
	bot.close();
});

test('someone else’s message, and a channel out of sight', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo], [{ name: 'lounge' }, { name: 'office' }]);
	const { lounge, office } = space.channels;
	const bot = await makeGrpcBot(maren);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	const [seen, hidden] = [await say(maren, lounge, 'Hers'), await say(maren, office, 'Secret')];
	const everyone = (await maren.ok('GET', `/servers/${space.id}/roles`)).find(
		(r: { is_default?: boolean }) => r.is_default
	);
	await maren.ok('PUT', `/servers/${space.id}/overrides`, {
		scope_type: 'channel',
		scope_id: office,
		target_type: 'role',
		target_id: everyone.id,
		allow: '0',
		deny: String(Permissions.READ_MESSAGES)
	});

	const theirs = await teo.call('DELETE', `/channels/${lounge}/messages/${seen.id}`);
	expect([theirs.status, theirs.body.missing]).toEqual([403, 'MANAGE_MESSAGES']);
	const refusal = await bot
		.call('DeleteMessage', { channel_id: lounge, message_id: seen.id })
		.catch((e) => e);
	expect(refusal.code).toBe(status.PERMISSION_DENIED);
	expect(refusal.metadata.get('missing-permission')).toEqual(['MANAGE_MESSAGES']);

	// Nothing about what they would need in a channel they can't see.
	for (const [method, path, body] of [
		['DELETE', `/channels/${office}/messages/${hidden.id}`],
		['DELETE', `/channels/${lounge}/messages/${hidden.id}`],
		['POST', `/channels/${office}/pins`, { message_id: hidden.id }],
		['POST', `/channels/${office}/messages`, { content: 'x', attachments: [file] }],
		['POST', '/voice/token', { channel_id: office, ...CALL_KEYS }],
		['POST', '/uploads/presign', { ...file, mime_type: 'image/png', channel_id: office }]
	] as [string, string, unknown?][]) {
		const { status: code, body: said } = await teo.call(method, path, body);
		expect(code, path).toBeGreaterThanOrEqual(400);
		expect([undefined, 'READ_MESSAGES'], path).toContain(said.missing);
	}
	bot.close();
});

test('files need their permission on every way into a channel', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const { lounge } = space.channels;
	const bot = await makeGrpcBot(maren);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	await setEveryone(maren, space, ...without(USUAL, 'ATTACH_FILES'));

	const upload = { filename: 'a.png', mime_type: 'image/png', size: 9, channel_id: lounge };
	const presign = await teo.call('POST', '/uploads/presign', upload);
	expect([presign.status, presign.body.missing]).toEqual([403, 'ATTACH_FILES']);
	// Uploaded for no channel in particular, then sent there: as from the library.
	const loose = await teo.call('POST', '/uploads/presign', { ...upload, channel_id: undefined });
	expect(loose.status).toBeLessThan(300);
	const sent = await teo.call('POST', `/channels/${lounge}/messages`, { attachments: [file] });
	expect([sent.status, sent.body.missing]).toEqual([403, 'ATTACH_FILES']);
	const encrypted = await teo.call('POST', `/channels/${lounge}/messages`, {
		attachments: [file],
		encrypted: { epoch: 1, device: 'x', nonce: 'x', ciphertext: 'x', signature: 'x' }
	});
	expect(encrypted.status).toBeGreaterThanOrEqual(400);
	const start = await say(teo, lounge, 'Side talk?');
	const thread = await teo.ok('POST', `/channels/${lounge}/threads`, {
		message_id: start.id,
		name: 'Side talk'
	});
	const inThread = await teo.call('POST', `/channels/${thread.id}/messages`, {
		attachments: [file]
	});
	expect([inThread.status, inThread.body.missing]).toEqual([403, 'ATTACH_FILES']);
	expect(
		await sql(`SELECT * FROM message WHERE sender_id = '${teo.did}' AND attachments != []`)
	).toEqual([[]]);

	// A conversation isn't the server's business.
	const dm = await openDm(teo, maren);
	await teo.ok('POST', `/channels/${dm}/messages`, { attachments: [file] });

	const page = await teo.open(browser, space.url('lounge'));
	const attach = page.getByTitle("You don't have permission to attach files in this channel");
	await expect(attach).toHaveCount(2);
	await expect(attach.first()).toBeDisabled();
	await page.screenshot({ path: test.info().outputPath('no-files.png') });
	await setEveryone(maren, space, ...USUAL);
	await expect(page.getByTitle('Attach file', { exact: true })).toBeEnabled();
	expect((await teo.call('POST', '/uploads/presign', upload)).status).toBeLessThan(300);
	bot.close();
});

test('without the permission for embeds, links stay plain and bots are refused', async () => {
	const site = createServer((_, res) =>
		res
			.writeHead(200, { 'content-type': 'text/html' })
			.end('<meta property="og:title" content="A fine page">')
	);
	await new Promise<void>((up) => site.listen(0, '127.0.0.1', up));
	const link = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const { lounge } = space.channels;
	const bot = await makeGrpcBot(maren);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	const embedsOf = async (id: string) =>
		(await maren.ok('GET', `/channels/${lounge}/messages/${id}`)).embeds ?? [];

	await setEveryone(maren, space, ...without(USUAL, 'EMBED_LINKS'));
	const [his, its] = [
		await say(teo, lounge, `${link}/a`),
		await bot.call('SendMessage', { channel_id: lounge, body: { content: `${link}/b` } })
	];
	const refused = await bot
		.call('SendMessage', { channel_id: lounge, body: { embeds: [{ title: 'Card' }] } })
		.catch((e) => e);
	expect(refused.metadata.get('missing-permission')).toEqual(['EMBED_LINKS']);
	// Nor by changing one that is there.
	const changed = await bot
		.call('EditMessage', { channel_id: lounge, message_id: its.id, embeds: [{ title: 'Card' }] })
		.catch((e) => e);
	expect(changed.metadata?.get('missing-permission')).toEqual(['EMBED_LINKS']);

	// The owner may do everything: by the time hers has one, his would.
	const hers = await say(maren, lounge, `${link}/c`);
	await expect.poll(() => embedsOf(hers.id)).toMatchObject([{ title: 'A fine page' }]);
	expect(await embedsOf(his.id)).toEqual([]);
	expect(await embedsOf(its.id)).toEqual([]);

	await setEveryone(maren, space, ...USUAL);
	const again = await say(teo, lounge, `${link}/d`);
	await expect.poll(() => embedsOf(again.id)).toMatchObject([{ title: 'A fine page' }]);
	await bot.call('SendMessage', { channel_id: lounge, body: { embeds: [{ title: 'Card' }] } });
	bot.close();
	site.close();
});

test('whoever may not mention everyone is told that nobody was', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const { lounge } = space.channels;
	const bot = await makeGrpcBot(maren);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });

	await setEveryone(maren, space, ...USUAL);

	const page = await teo.open(browser, space.url('lounge'));
	await send(page, '@everyone pizza is here');
	await expect(row(page, 'pizza is here')).toBeVisible();
	await expect(page.getByText(/Sent, but nobody was notified/)).toBeVisible();
	await page.screenshot({ path: test.info().outputPath('nobody.png') });

	const body = { content: '<@everyone> build failed' };
	const said = await bot.call('SendMessage', { channel_id: lounge, body });
	expect(said).toMatchObject({ content: '<@everyone> build failed', missing: 'MENTION_EVERYONE' });
	// Only in the answer, not for whoever reads it.
	const stored = await maren.ok('GET', `/channels/${lounge}/messages`);
	expect(stored.map((m: object) => 'missing' in m)).toEqual([false, false]);

	await setEveryone(maren, space, ...USUAL, 'MENTION_EVERYONE');
	expect((await say(teo, lounge, '<@everyone> again')).missing).toBeUndefined();
	const heard = await bot.call('SendMessage', { channel_id: lounge, body });
	expect(heard.missing ?? null).toBeNull();
	bot.close();
});

test('a command says what its bot can’t do here, and the install page warns', async ({
	browser
}) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const { lounge } = space.channels;
	const bot = await makeGrpcBot(maren, 'Exporter');
	await bot.call('SetCommands', {
		commands: [
			{
				name: 'export',
				description: 'As a file',
				bot_permissions: String(Permissions.MANAGE_ROLES)
			},
			{ name: 'ping', description: 'Is it there' }
		]
	});
	await maren.ok('PATCH', `/bots/${enc(bot.did)}`, {
		install_permissions: String(Permissions.MANAGE_ROLES)
	});

	const page = await maren.open(browser, `/bots/${enc(bot.did)}/install`, phone);
	const warning = page.getByRole('status').filter({ hasText: "won't work" });
	await expect(page.getByRole('switch', { name: 'Manage roles' })).toBeVisible();
	await expect(warning).toHaveCount(0);
	await page.getByRole('switch', { name: 'Manage roles' }).click();
	await expect(warning).toContainText('/export needs: Manage roles');
	await expect(warning).not.toContainText('/ping');
	await page.screenshot({ path: test.info().outputPath('warning.png') });
	await page.getByRole('button', { name: 'Add bot' }).click();
	await expect(page.getByText('Exporter is now in')).toBeVisible();

	await bot.connect();
	await bot.next('ready');
	const commands = await teo.ok('GET', `/channels/${lounge}/commands`);
	const use = (name: string) =>
		teo.call('POST', `/channels/${lounge}/interactions`, {
			type: 'command',
			command_id: commands.find((c: { name: string }) => c.name === name).id,
			options: []
		});
	const refused = await use('export');
	expect(refused.status).toBe(403);
	expect(refused.body.message).toBe(
		`The bot can't do this here. Its role needs the permission: "Manage roles"`
	);
	expect(refused.body.missing).toBeUndefined();
	expect((await use('ping')).status).toBe(201);
	await bot.next('interaction_create', (i) => i.command_name === 'ping');
	expect(bot.of('interaction_create')).toHaveLength(1);

	const role = await maren.ok('POST', `/servers/${space.id}/roles`, {
		name: 'Exporting',
		permissions: String(Permissions.MANAGE_ROLES)
	});
	await maren.ok('POST', `/servers/${space.id}/members/${enc(bot.did)}/roles/${role.id}`);
	expect((await use('export')).status).toBe(201);
	await bot.next('interaction_create', (i) => i.command_name === 'export');
	bot.close();
});
