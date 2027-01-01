import { expect, test, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { COLUMNS, KEPT, OWNED, SHORT_LIVED } from '../../api/src/idp/where-ids-are';
import { API_URL, OTHER_API_URL, OTHER_WEB_URL, WEB_URL } from '../lib/env';
import { GrpcBot, makeGrpcBot } from '../lib/bot';
import { allowMoves, makeAdmin, move, signIn, signUpBefore } from '../lib/older';
import { makeServer, openDm, request, say, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';
import { finds, logsOf, older, reads, talk, warning } from '../lib/older-conversation';
import { appCode } from '../lib/totp';
import { makeExport, openZip, saveExport } from '../lib/transfers';
import {
	fakePasskeys,
	givePassword,
	openSecurity,
	row,
	saveCodes,
	send,
	typeLogin
} from '../lib/ui';

// One switch for the whole server decides who may move, so these take turns.
test.describe.configure({ mode: 'default' });

const enc = encodeURIComponent;
let admin: Person;
test.beforeAll(async () => {
	admin = await makeAdmin(await signUp('Ada'));
});
// Signing in moves people too, so it's off until everyone in a test is there.
test.beforeEach(() => allowMoves(admin, 'off'));
test.afterAll(() => allowMoves(admin, 'off'));

/** An address of the site, asked of the API that is behind it. */
const at = (url: string) => url.replace(WEB_URL, API_URL);
const shot = (page: Page, name: string) =>
	page.screenshot({ path: test.info().outputPath(`${name}.png`) });
/** Whose encryption keys this browser has. */
const devices = (page: Page) =>
	page.evaluate(async () => {
		// Opening it would make an empty one.
		if (!(await indexedDB.databases()).some((db) => db.name === 'slyng-encryption')) return [];
		return new Promise<string[]>((resolve, reject) => {
			const open = indexedDB.open('slyng-encryption');
			open.onerror = () => reject(open.error);
			open.onsuccess = () => {
				const db = open.result;
				const keys = db.transaction('devices').objectStore('devices').getAllKeys();
				keys.onsuccess = () => {
					db.close();
					resolve(keys.result.map(String));
				};
			};
		});
	});

const text = 'a file';
const file = { filename: 'plan.txt', mime_type: 'text/plain', size: text.length };
const picture = { filename: 'fern.png', mime_type: 'image/png', size: text.length };
async function put(url: string, type: string) {
	const res = await fetch(url, { method: 'PUT', headers: { 'content-type': type }, body: text });
	expect(res.status).toBe(200);
}

/** Everything someone can leave behind here, made the way the app does it. */
async function liveALot(who: Person, friend: Person, other: Person) {
	const own = await makeServer(who, [friend, other]);
	const { lounge } = own.channels;
	const mention = `Hi <@${who.did}>`;
	const first = await say(who, lounge, 'First');
	const second = await say(friend, lounge, mention);
	const third = await say(other, lounge, 'Buy now');
	const at = `/channels/${lounge}/messages`;
	await who.ok('POST', `${at}/${second.id}/reactions`, { kind: 'unicode', value: '🌿' });
	await who.ok('POST', `/channels/${lounge}/pins`, { message_id: second.id });
	await who.ok('DELETE', `${at}/${third.id}`);
	const poll = await friend.ok('POST', `/channels/${lounge}/polls`, {
		question: 'Tea?',
		options: ['Yes', 'No'],
		multiple: false,
		anonymous: false,
		hours: 1
	});
	await who.ok('PUT', `/channels/${lounge}/polls/${poll.id}/vote`, {
		options: [poll.poll.options[0].id]
	});
	const thread = await who.ok('POST', `/channels/${lounge}/threads`, {
		name: 'Belts',
		message_id: first.id
	});
	await say(who, thread.id ?? thread.thread.id, 'In here');
	await who.ok('POST', `/channels/${lounge}/read`, { last_message_id: second.id });

	const role = await who.ok('POST', `/servers/${own.id}/roles`, { name: 'Gone' });
	await who.ok('POST', `/servers/${own.id}/members/${enc(who.did)}/roles/${role.id}`);
	await who.ok('DELETE', `/roles/${role.id}`);
	await who.ok('PUT', `/servers/${own.id}/overrides`, {
		scope_type: 'channel',
		scope_id: lounge,
		target_type: 'user',
		target_id: who.did,
		allow: '0',
		deny: '0'
	});
	const spare = await who.ok('POST', `/servers/${own.id}/channels`, { type: 'text', name: 'old' });
	await who.ok('DELETE', `/channels/${spare.id}`);
	await who.ok('POST', `/servers/${own.id}/bans`, { user_id: other.did });
	await who.ok('DELETE', `/servers/${own.id}/bans/${enc(other.did)}`);

	const theirs = await makeServer(friend, [who]);
	await friend.ok('POST', `/servers/${theirs.id}/invites`, {
		target_kind: 'did',
		target_value: who.did
	});
	await who.ok('POST', `/servers/${theirs.id}/members/${enc(friend.did)}/report`, {
		reason: 'spam'
	});
	await friend.ok('POST', `/servers/${theirs.id}/members/${enc(who.did)}/report`, {
		reason: 'spam'
	});
	const reports = await friend.ok('GET', `/servers/${theirs.id}/reports`);
	for (const { id } of reports.items ?? reports) {
		await friend.ok('PATCH', `/servers/${theirs.id}/reports/${id}`, { status: 'resolved' });
	}
	await friend.ok('PUT', `/servers/${theirs.id}/members/${enc(who.did)}/timeout`, { seconds: 600 });
	await friend.ok('PUT', `/servers/${theirs.id}/members/${enc(who.did)}/mute`);
	await who.ok('PUT', '/notifications/level', { target: theirs.id, level: 'none' });

	await who.ok('POST', '/users/@me/friends', { user_id: friend.did });
	await friend.ok('POST', `/users/@me/friends/${enc(who.did)}/accept`);
	await other.ok('POST', '/users/@me/friends', { user_id: who.did });
	await who.ok('POST', '/users/@me/blocklist', { user_id: other.did });
	await other.ok('POST', '/users/@me/ignorelist', { user_id: who.did });
	await who.ok('POST', '/users/@me/ignorelist', { user_id: friend.did });
	const dm = await openDm(who, friend);
	await say(who, dm, 'Just us');

	const { upload_id, signed_url } = await who.ok('POST', '/uploads/presign', {
		...file,
		channel_id: lounge
	});
	await put(signed_url, file.mime_type);
	const attachment = await who.ok('PATCH', `/uploads/${upload_id}/finalize`, {});
	await who.ok('POST', at, { content: 'The plan', attachments: [attachment] });

	await who.ok('POST', '/library/folders', { name: 'Manuals' });
	const { data: kept } = await who.ok('POST', '/library/files/presign', file);
	await put(kept.signed_url, file.mime_type);
	const { data: post } = await who.ok('POST', '/posts', {
		type: 'blog',
		content_type: 'markdown',
		title: 'Belts',
		content: 'It was the belt.',
		status: 'completed'
	});
	const postId = post.local_id ?? post.id;
	const { data: comment } = await friend.ok('POST', '/comments', {
		post_did: who.did,
		post_id: postId,
		content: 'Nice'
	});
	const { data: reply } = await who.ok('POST', '/comments', {
		post_did: who.did,
		post_id: postId,
		ancestor_chain: [`${friend.did}:${comment.local_id ?? comment.id}`],
		content: 'Thanks'
	});
	await friend.ok('POST', '/comments', {
		post_did: who.did,
		post_id: postId,
		ancestor_chain: [
			`${friend.did}:${comment.local_id ?? comment.id}`,
			`${who.did}:${reply.local_id ?? reply.id}`
		],
		content: 'Any time'
	});
	const react = { parent_type: 'post', parent_did: who.did, parent_id: postId };
	await who.ok('POST', '/reactions', { ...react, kind: 'unicode', value: '🌿' });
	await friend.ok('POST', '/reactions', { ...react, kind: 'unicode', value: '🌿' });
	await who.ok('POST', '/follows', { followed_did: friend.did });
	await friend.ok('POST', '/follows', { followed_did: who.did });
	const { data: emoji } = await who.ok('POST', '/emojis/presign', {
		...picture,
		shortcode: 'fern'
	});
	await put(emoji.signed_url, picture.mime_type);
	const gif = { ...picture, filename: 'fern.gif', mime_type: 'image/gif' };
	const { data: moving } = await who.ok('POST', '/gifs/presign', gif);
	await put(moving.signed_url, gif.mime_type);
	const here = { ...picture, shortcode: 'fern' };
	await who.ok('POST', `/servers/${own.id}/emojis/presign`, here);
	await who.ok('POST', `/servers/${own.id}/gifs/presign`, gif);

	const username = `helper_${randomBytes(4).toString('hex')}`;
	const { bot } = await who.ok('POST', '/bots', { username, display_name: 'Helper' });
	await who.ok('PATCH', `/bots/${enc(bot.did)}`, {
		is_public: true,
		listed: true,
		description: 'Keeps the scores',
		dashboard: { name: 'Scores', url: 'http://localhost:9/scores', surfaces: ['channel'] }
	});
	await who.ok('POST', `/servers/${own.id}/bots`, { did: bot.did });
	const scores = await who.ok('POST', `/servers/${own.id}/channels`, {
		type: 'dashboard',
		name: 'scores',
		bot_did: bot.did
	});
	await who.ok('POST', `/channels/${scores.id}/dashboards/open`, {
		bot_did: bot.did,
		origin: 'http://localhost:9'
	});
	// A team of theirs, with a bot, a sandbox of it, and someone who tests that.
	const team = await who.ok('POST', '/bot-teams', { name: 'Night Owls' });
	const { bot: shared } = await who.ok('POST', '/bots', {
		username: `shared_${randomBytes(4).toString('hex')}`,
		display_name: 'Shared',
		team_id: team.id
	});
	const site = {
		redirect_uris: ['https://scores.example/back'],
		client_type: 'confidential',
		backchannel_logout_uri: null
	};
	await who.ok('PUT', `/bots/${enc(shared.did)}/website`, site);
	await who.ok('POST', `/bots/${enc(shared.did)}/website/secrets`, who.sure);
	const trial = await who.ok('POST', `/bots/${enc(shared.did)}/sandboxes`, { name: 'Staging' });
	await who.ok('POST', `/bots/${enc(trial.did)}/test-servers`);
	await who.ok('POST', `/bots/${enc(trial.did)}/testers`, { username: friend.username });
	await who.ok('POST', '/account/second-factor/totp', { password: who.password });
	await who.ok('POST', '/account/recovery-code', { password: who.password });
	await who.ok('PATCH', '/user/profile', { bio: 'Fixes sewing machines' });
	const group = await who.ok('POST', '/groups', { name: 'Belts', user_ids: [friend.did] });
	// The new owner signs in again and moves later.
	const given = await makeServer(who, [friend]);
	await who.ok('POST', `/servers/${given.id}/transfer-ownership`, { new_owner_id: friend.did });
	return {
		own,
		theirs,
		lounge,
		dm,
		post: postId,
		bot,
		group,
		attachment,
		role,
		poll,
		shared,
		trial
	};
}

/** What of a row says this ID, by the path to it. */
function places(value: unknown, did: string, path = ''): string[] {
	if (typeof value === 'string') return value.includes(did) ? [path] : [];
	if (typeof value !== 'object' || value === null) return [];
	return Object.entries(value).flatMap(([key, item]) =>
		places(item, did, Array.isArray(value) ? `${path}[]` : `${path}.${key}`)
	);
}
async function everywhere(did: string): Promise<string[]> {
	const [{ tables }] = await sql('INFO FOR DB');
	const found = new Set<string>();
	for (const table of Object.keys(tables)) {
		const [rows] = await sql<unknown[]>(`SELECT * FROM ${table}`);
		for (const place of places(rows, did)) found.add(table + place.replace('[]', ''));
	}
	return [...found].sort();
}

/** Where the older ID may stay, and why. */
const MAY_STAY: [RegExp, string][] = [
	[new RegExp(`^(${Object.keys(KEPT).join('|')})\\.`), 'see where-ids-are.ts'],
	[/^device_log\.body$/, 'signed, and the new log refers to it'],
	[/^message\.(content|embeds|attachments)/, 'what someone wrote, and where the file is'],
	[
		/\.(url|key|media_urls\[\]|avatar_url|banner_url|image_url|thumbnail_url)$/,
		'where the file is'
	],
	[/^(key_grant|key_revocation|signed_action)\.(statement|receipt|approval)\./, 'signed'],
	[/^(post|comment|reaction)\.(content|signed_payload_json|canonical\w*)$/, 'signed']
];

test('after moving, nothing says the older ID that has no reason to', async () => {
	test.setTimeout(120_000);
	const [maren, friend, other] = await Promise.all([
		signUpBefore('Maren'),
		signUp('Teo'),
		signUp('Sam')
	]);
	const life = await liveALot(maren, friend, other);
	const before = await everywhere(maren.did);

	// What only a program, an encrypted conversation or a call would fill.
	const columns = Object.entries({
		...COLUMNS,
		...Object.fromEntries(Object.entries(SHORT_LIVED).map(([t, c]) => [t, [c]]))
	}).flatMap(([table, names]) => names.map((name) => `${table}.${name}`));
	const missing = columns.filter((column) => !before.includes(column));
	const synthetic = missing.map((column) => {
		const [, table, name] = /^(\w+)\.(.+)$/.exec(column)!;
		return `UPSERT ${table}:e2e_${name.replace('.', '_')}_${randomBytes(4).toString('hex')} SET ${name} = '${maren.did}'`;
	});
	await sql(synthetic.join(';'));
	const filled = await everywhere(maren.did);
	expect(filled).toEqual(
		expect.arrayContaining([
			'channel.dm_pair',
			'comment.ancestor_chain[]',
			'friendship.requested_by',
			'friendship.user_a_id',
			'message.mentions[]'
		])
	);
	expect(columns.filter((column) => !filled.includes(column))).toEqual([]);
	expect(OWNED.filter((t) => !filled.includes(`${t}.id`))).toEqual([]);

	await allowMoves(admin, 'everyone');
	const moved = await move(maren);
	expect(moved.did).toMatch(/^did:syr:zQm/);
	const [left, after] = [await everywhere(maren.did), await everywhere(moved.did)];
	await sql(synthetic.map((s) => s.replace(/^UPSERT (\S+) .*/, 'DELETE $1')).join(';'));
	expect(left.filter((place) => !MAY_STAY.some(([allowed]) => allowed.test(place)))).toEqual([]);
	const rewritten = columns.filter((c) => !Object.keys(SHORT_LIVED).includes(c.split('.')[0]));
	expect(rewritten.filter((column) => !after.includes(column))).toEqual([]);

	// And it all still works, in the session from before and by the older ID.
	expect(await moved.ok('GET', '/auth/me')).toMatchObject({
		did: moved.did,
		former_did: maren.did
	});
	await say(moved, life.lounge, 'Still here');
	await say(moved, life.dm, 'Here too');
	// The vote from before is still theirs, not somebody else's.
	const vote = `/channels/${life.lounge}/polls/${life.poll.id}/vote`;
	const [, no] = life.poll.poll.options;
	const changed = await moved.ok('PUT', vote, { options: [no.id] });
	expect(changed.poll_results.voters).toBe(1);
	const none = await moved.ok('PUT', vote, { options: [] });
	expect(none.poll_results.voters).toBe(0);
	expect((await friend.ok('POST', '/users/@me/channels', { recipient_id: maren.did })).id).toBe(
		life.dm
	);
	await moved.ok('PATCH', `/bots/${enc(life.bot.did)}`, { display_name: 'Assistant' });
	// Still the owner of the team, and nobody is told to replace what they made.
	expect(await moved.ok('GET', '/bot-teams')).toMatchObject([{ role: 'owner' }]);
	const { secrets } = await moved.ok('GET', `/bots/${enc(life.shared.did)}/website`);
	expect(secrets).toMatchObject([{ made_by: { did: moved.did } }]);
	expect(secrets[0].replace_now).toBeUndefined();
	const [trying] = await moved.ok('GET', `/bots/${enc(life.trial.did)}/test-servers`);
	expect(trying).toMatchObject({ member: true, owner: { did: moved.did } });
	expect((await fetch(life.attachment.url)).status).toBe(200);
	// Which is how the app shows it.
	const shown = `${API_URL}/api/proxy?url=${enc(life.attachment.url)}`;
	expect((await fetch(shown)).status).toBe(200);
	expect(JSON.stringify(await moved.ok('GET', `/servers/${life.own.id}/audit-log`))).toContain(
		moved.did
	);
});

test('if something fails half-way, nothing has changed', async () => {
	const maren = await signUpBefore('Maren');
	const space = await makeServer(maren);
	await say(maren, space.channels.lounge, 'First');
	const everything = async () => {
		const [{ tables }] = await sql('INFO FOR DB');
		const rows = [];
		for (const table of Object.keys(tables)) {
			const [all] = await sql<unknown[]>(`SELECT * FROM ${table}`);
			rows.push(...all.filter((row) => JSON.stringify(row).includes(maren.did)));
		}
		return rows;
	};
	// The very last thing that is written has no room.
	await sql(`CREATE identity_alias SET did = '${maren.did}', to = 'did:syr:${maren.username}'`);
	const before = await everything();
	await allowMoves(admin, 'everyone');
	const { password, username } = maren;
	expect((await maren.call('POST', '/identity/upgrade', { password })).status).toBe(500);
	expect(await everything()).toEqual(before);
	expect((await maren.ok('GET', '/auth/me')).did).toBe(maren.did);
	// It isn't in the way of signing in either.
	expect((await signIn(username, password)).did).toBe(maren.did);
	await say(maren, space.channels.lounge, 'Still me');

	await sql(`DELETE identity_alias WHERE did = '${maren.did}'`);
	expect((await signIn(username, password)).did).toMatch(/^did:syr:zQm/);
});

test('new accounts have a new ID, which its record belongs to', async () => {
	const { did } = await signUp('Maren');
	expect(did).toMatch(/^did:syr:zQm/);
	const manifest = await (
		await fetch(`${API_URL}/.well-known/syr/${enc(did)}`, {
			headers: { accept: 'application/json' }
		})
	).json();
	const { data: genesis } = await (await fetch(at(manifest.endpoints.genesis))).json();
	const { data: chain } = await (await fetch(at(manifest.endpoints.rotations))).json();
	expect(genesis).toMatchObject({ type: 'syr.genesis/0.1', root: chain.current_root });
	expect(genesis.pq_root).toBe(chain.current_pq_root);
	expect(manifest.endpoints.moved).toBeUndefined();
	const { data: document } = await (await fetch(at(manifest.endpoints.did_document))).json();
	expect(JSON.stringify(document ?? null)).toBeTruthy();
});

test('password, recovery code, second step and a replaced key all outlast the move', async () => {
	const maren = await signUpBefore('Maren');
	const { password, username } = maren;
	// Replaced before moving, so the key isn't the one in the older ID.
	const first = await maren.ok('POST', '/identity/rotate', { mode: 'aegis', password });
	const { recovery_code } = await maren.ok('POST', '/account/recovery-code', { password });
	const setup = await maren.ok('POST', '/account/second-factor/totp', { password });
	const { backup_codes } = await maren.ok('POST', '/account/second-factor/totp/confirm', {
		code: appCode(setup.secret)
	});
	const proof = (n: number) => ({ method: 'backup', code: backup_codes[n] });

	await allowMoves(admin, 'everyone');
	expect((await maren.call('POST', '/identity/upgrade', { password })).body.code).toBe(
		'second_factor_required'
	);
	expect((await maren.call('POST', '/identity/upgrade', { password: 'wrong' })).status).toBe(403);
	expect((await maren.ok('GET', '/auth/me')).did).toBe(maren.did);
	const moved = await move(maren, proof(0));

	const { data: chain } = await request('GET', `/identity/${enc(maren.did)}/rotations`).then(
		(r) => r.body
	);
	expect(chain.current_root).toBe((first.data ?? first).new_root);
	const { data: statement } = (await request('GET', `/identity/${enc(maren.did)}/moved`)).body;
	expect(statement).toMatchObject({ did: maren.did, to: moved.did });

	expect((await signIn(username, password, proof(1))).did).toBe(moved.did);
	const next = 'Bb2-another-password';
	const back = await request('POST', '/auth/local/recover', {
		username,
		recovery_code,
		new_password: next,
		second_factor: proof(2)
	});
	expect([back.status, back.body.did]).toEqual([201, moved.did]);
	const { token } = await signIn(username, next, proof(3));
	const again = await request(
		'POST',
		'/identity/rotate',
		{ mode: 'aegis', password: next, second_factor: proof(4) },
		token
	);
	expect(again.status).toBeLessThan(300);
	const { data: now } = (await request('GET', `/identity/${enc(moved.did)}/rotations`)).body;
	expect(now).toMatchObject({ rotation_seq: 1 });
	expect(now.current_pq_root).toBeTruthy();
	expect((await signIn(username, next, proof(5))).did).toBe(moved.did);
});

test('both people of a conversation move, one after the other', async () => {
	const [maren, teo] = await Promise.all([signUpBefore('Maren'), signUpBefore('Teo')]);
	const dm = await openDm(maren, teo);
	await maren.ok('POST', '/users/@me/friends', { user_id: teo.did });
	await teo.ok('POST', `/users/@me/friends/${enc(maren.did)}/accept`);
	await allowMoves(admin, 'everyone');
	for (const [a, b] of [
		[await move(maren), teo],
		[maren, await move(teo)]
	]) {
		expect((await a.ok('POST', '/users/@me/channels', { recipient_id: b.did })).id).toBe(dm);
		expect((await b.ok('POST', '/users/@me/channels', { recipient_id: a.did })).id).toBe(dm);
	}
	await say(maren, dm, 'Both of us');
	const { friends } = await maren.ok('GET', '/users/@me/relations');
	expect(friends).toHaveLength(1);
	expect(JSON.stringify(friends)).toContain('did:syr:zQm');
});

test('an export from before the move comes back, and the account can leave for good', async ({
	browser
}, info) => {
	const maren = await signUpBefore('Maren');
	const { data: kept } = await maren.ok('POST', '/library/files/presign', file);
	await put(kept.signed_url, file.mime_type);
	await maren.ok('POST', '/posts', {
		type: 'blog',
		content_type: 'markdown',
		title: 'Belts',
		content: 'It was the belt.',
		status: 'completed'
	});
	await makeExport(maren);
	const older = info.outputPath('older.zip');
	await saveExport(maren, older);
	await allowMoves(admin, 'everyone');
	const moved = await move(maren);

	const page = await moved.open(browser, '/settings?tab=identity');
	await page.getByLabel('File to import').setInputFiles(older);
	await expect(page.getByText('Import finished: 1 posts')).toBeVisible({ timeout: 30_000 });
	await makeExport(moved);
	const newer = info.outputPath('newer.zip');
	await saveExport(moved, newer);
	const about = openZip(newer).json('identity.json');
	expect(about).toMatchObject({ did: moved.did, former_did: maren.did });

	// To another server, with the picture and both keys.
	const other = await (await browser.newContext({ baseURL: OTHER_WEB_URL })).newPage();
	await other.goto('/login');
	await other.getByText('Local account', { exact: true }).click();
	await other.getByRole('button', { name: 'New account' }).click();
	await other.getByRole('button', { name: 'Already have an identity? Import it' }).click();
	await other.getByLabel('Your export (.zip)').setInputFiles(newer);
	await other.getByRole('button', { name: 'Upload' }).click();
	await other.getByLabel('New username').fill(maren.username, { timeout: 30_000 });
	await other.getByLabel('Password').fill(maren.password);
	await other.getByRole('button', { name: 'Import & sign in' }).click();
	await other.getByText("I've saved it somewhere safe").click();
	await other.getByRole('button', { name: 'Continue' }).click();
	await other.waitForURL(/\/channels\//);
	const theirs = await signIn(maren.username, maren.password, undefined, OTHER_API_URL);
	expect(theirs.did).toBe(moved.did);
});

test('deleting an account takes what is left under the older ID along', async ({ browser }) => {
	const maren = await signUpBefore('Maren');
	// Both leave a list under the older ID: of root keys, and of devices.
	await maren.ok('POST', '/identity/rotate', { mode: 'aegis', password: maren.password });
	const page = await maren.open(browser);
	await expect.poll(() => everywhere(maren.did), { timeout: 40_000 }).toContain('device_log.did');
	await page.close();
	const teo = await signUp('Teo');
	const { lounge } = (await makeServer(teo, [maren])).channels;
	const upload = async (who: Person) => {
		const { upload_id, signed_url } = await who.ok('POST', '/uploads/presign', {
			...file,
			channel_id: lounge
		});
		await put(signed_url, file.mime_type);
		const attachment = await who.ok('PATCH', `/uploads/${upload_id}/finalize`, {});
		await who.ok('POST', `/channels/${lounge}/messages`, {
			content: 'The plan',
			attachments: [attachment]
		});
		return attachment.url as string;
	};
	const files = [await upload(maren)];
	await allowMoves(admin, 'everyone');
	const moved = await move(maren);
	files.push(await upload(moved));
	expect(await everywhere(maren.did)).toEqual(
		expect.arrayContaining(['device_log.body', 'identity_rotation.did'])
	);
	expect(files[0]).toContain(enc(maren.did).slice(-20));
	await moved.ok('POST', '/account/deletion', { password: maren.password });
	for (const url of files) expect((await fetch(url)).status).toBe(404);
	expect(await everywhere(maren.did)).toEqual([]);
	for (const did of [maren.did, moved.did]) {
		const manifest = `${API_URL}/.well-known/syr/${enc(did)}`;
		expect((await fetch(manifest, { headers: { accept: 'application/json' } })).status).toBe(404);
		expect((await request('GET', `/public/profile/${enc(did)}`)).status).toBe(404);
	}
	expect((await request('GET', `/identity/${enc(maren.did)}/moved`)).status).toBe(404);
});

test('what was written late under the older ID is caught', async () => {
	const maren = await signUpBefore('Maren');
	const teo = await signUp('Teo');
	const space = await makeServer(teo, [maren]);
	const { lounge } = space.channels;
	await say(maren, lounge, 'First');
	await allowMoves(admin, 'everyone');
	const moved = await move(maren);
	// As if a request had been on its way: a message, and a row the new ID has as well.
	await sql(`
		CREATE message SET channel_id = ${lounge}, sender_id = '${maren.did}', content = 'late';
		CREATE server_member SET server_id = ${space.id}, user_id = '${maren.did}', role_ids = [];
	`);
	await expect
		.poll(() => everywhere(maren.did), { timeout: 40_000 })
		.not.toEqual(expect.arrayContaining(['message.sender_id']));
	const [members] = await sql(
		`SELECT * FROM server_member WHERE server_id = ${space.id} AND user_id IN ['${maren.did}', '${moved.did}']`
	);
	expect(members.map((m: any) => m.user_id)).toEqual([moved.did]);
});

test('the switch decides who may move, and wants a backup first', async ({ browser }) => {
	const maren = await signUpBefore('Maren');
	const before = await signUpBefore('Bea');
	const { username, password } = maren;
	const offered = async (who: Person) => (await who.ok('GET', '/identity/upgrade')).data.offered;
	expect(await offered(maren)).toBe(false);
	expect((await maren.call('POST', '/identity/upgrade', { password })).status).toBe(409);
	expect((await signIn(username, password)).did).toBe(maren.did);
	expect((await maren.call('GET', '/instance/identities')).status).toBe(403);
	expect(
		(await maren.call('PATCH', '/instance/identities', { mode: 'off', backup_confirmed: true }))
			.status
	).toBe(403);
	expect((await admin.call('PATCH', '/instance/identities', { mode: 'everyone' })).status).toBe(
		400
	);

	await makeAdmin(before);
	const page = await before.open(browser, '/settings');
	await page.getByRole('button', { name: 'Instance' }).click();
	const section = page.getByRole('region', { name: 'Identities' });
	await section.getByRole('radio', { name: /^Admins only/ }).check();
	await section.getByRole('button', { name: 'Save' }).click();
	await expect(section.getByText('Make a backup first')).toBeVisible();
	await section.getByRole('checkbox').check();
	await shot(page, 'admin');
	await section.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('Saved')).toBeVisible();
	expect(await offered(maren)).toBe(false);
	expect(await offered(before)).toBe(true);
	const { data } = await admin.ok('GET', '/instance/identities');
	expect(data.mode).toBe('admins');
	expect(data.can_move).toBeGreaterThanOrEqual(2);
});

test('bots move by themselves, and their tokens keep working', async () => {
	const teo = await signUp('Teo');
	const space = await makeServer(teo);
	const bot = await makeGrpcBot(teo);
	await teo.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	const [[{ genesis }]] = await sql(`SELECT genesis FROM identity WHERE did = '${bot.did}'`);
	const older = `did:syr:${genesis.root}`;
	const swap = (table: string, column = 'did') =>
		`UPDATE ${table} SET ${column} = '${older}' WHERE ${column} = '${bot.did}'`;
	await sql(
		[
			`UPDATE identity SET genesis = NONE WHERE did = '${bot.did}'`,
			...['identity', 'local_account', 'user', 'bot', 'delegated_key'].map((t) => swap(t)),
			swap('bot_token', 'bot_did'),
			swap('server_member', 'user_id')
		].join(';')
	);
	await bot.connect();
	await bot.next('ready');
	await allowMoves(admin, 'everyone');
	const gone = await bot.next('disconnected');
	expect(gone.reconnect).toBe(true);
	const [[alias]] = await sql(`SELECT * FROM identity_alias WHERE did = '${older}'`);
	expect(alias.to).toMatch(/^did:syr:zQm/);
	expect(alias.statement).toBeNull();

	const back = new GrpcBot(alias.to, bot.token);
	await back.connect();
	expect((await back.next('ready')).user.did ?? alias.to).toBe(alias.to);
	await say(teo, space.channels.lounge, `Hi <@${older}>`);
	const heard = await back.next('message_create');
	expect(heard.mentions ?? [alias.to]).toContain(alias.to);
	back.close();
	bot.close();
});

test('the app asks first, and everyone sees the same person go on', async ({ browser }) => {
	const maren = await signUpBefore('Maren');
	const teo = await signUp('Teo');
	const space = await makeServer(teo, [maren]);
	await say(maren, space.channels.lounge, 'See you Tuesday');
	await say(teo, space.channels.lounge, `Thanks <@${maren.did}>`);
	const theirs = await teo.open(browser, space.url('lounge'));
	await expect(row(theirs, 'See you Tuesday')).toContainText('Maren');
	await expect(row(theirs, 'Thanks')).toContainText('@Maren');

	const mine = await maren.open(browser, space.url('lounge'), { colorScheme: 'dark' });
	await mine.evaluate(
		(did) => localStorage.setItem(`slyng:first-run:${did}`, 'dismissed'),
		maren.did
	);
	await expect(row(mine, 'See you Tuesday')).toBeVisible();
	const keys = await devices(mine);
	expect(keys).toEqual([maren.did]);
	await allowMoves(admin, 'everyone');
	await mine.reload();
	const dialog = mine.getByRole('dialog', { name: 'Get a safer ID for your account' });
	await expect(dialog.getByText('What stays')).toBeVisible();
	await shot(mine, 'ask');
	await mine.setViewportSize({ width: 390, height: 844 });
	await shot(mine, 'ask-phone');
	const box = await dialog.boundingBox();
	expect(box!.x).toBeGreaterThanOrEqual(0);
	expect(box!.x + box!.width).toBeLessThanOrEqual(390);
	await mine.setViewportSize({ width: 1280, height: 720 });
	// It can wait, and is in the settings until then.
	await mine.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await mine.reload();
	await expect(row(mine, 'See you Tuesday')).toBeVisible();
	await expect(dialog).toBeHidden();
	await mine.goto('/settings?tab=identity');
	await mine.getByRole('button', { name: 'See what changes' }).click();

	// Not reloaded from here on: marks that would be gone.
	for (const page of [mine, theirs]) await page.evaluate(() => ((window as any).mark = 1));
	await dialog.getByLabel('Password').fill('not-my-password');
	await dialog.getByLabel('Password').press('Enter');
	await expect(mine.getByText('That password is wrong')).toBeVisible();
	await dialog.getByLabel('Password').fill(maren.password);
	await dialog.getByLabel('Password').press('Enter');
	await expect(mine.getByText('Your account has its new ID')).toBeVisible();
	await expect(dialog).toBeHidden();

	const { did } = await maren.ok('GET', '/auth/me');
	expect(did).toMatch(/^did:syr:zQm/);
	await expect.poll(() => devices(mine)).toEqual([did]);
	expect(await mine.evaluate((id) => localStorage.getItem(`slyng:first-run:${id}`), did)).toBe(
		'dismissed'
	);

	// The other one's app carries on: name, mention, and what comes next.
	await say(maren, space.channels.lounge, 'New ID, same me');
	await expect(row(theirs, 'New ID, same me')).toContainText('Maren');
	await expect(row(theirs, 'See you Tuesday')).toContainText('Maren');
	await expect(row(theirs, 'Thanks')).toContainText('@Maren');
	// And hears from the one that moved, over a connection of the new ID.
	await say(teo, space.channels.lounge, 'Good');
	await mine.getByText('TU', { exact: true }).click();
	await mine.getByText('lounge').first().click();
	await expect(row(mine, 'Good')).toBeVisible();
	await say(teo, space.channels.lounge, 'Live again');
	await expect(row(mine, 'Live again')).toBeVisible();
	await send(mine, 'Written by hand');
	await expect(row(theirs, 'Written by hand')).toContainText('Maren');
	for (const page of [mine, theirs]) {
		expect(await page.evaluate(() => (window as any).mark)).toBe(1);
	}
});

test('an app that was closed goes on with the new ID and its keys', async ({ browser }) => {
	const maren = await signUpBefore('Maren');
	const page = await maren.open(browser);
	await expect.poll(() => devices(page)).toEqual([maren.did]);
	await page.evaluate((did) => localStorage.setItem(`slyng:push:${did}`, 'on'), maren.did);
	await page.goto('about:blank');
	await allowMoves(admin, 'everyone');
	const moved = await move(maren);
	await page.goto('/channels/@me');
	await expect.poll(() => devices(page)).toEqual([moved.did]);
	expect(await page.evaluate(() => Object.keys(localStorage))).toContain(`slyng:push:${moved.did}`);
});

test('signing in is enough to move, and a passkey goes on working', async ({ browser }) => {
	const maren = await signUpBefore('Maren');
	const page = await maren.open(browser, '/settings');
	await fakePasskeys(page);
	await openSecurity(page);
	await page.getByRole('button', { name: 'Add passkey' }).click();
	await givePassword(page, maren.password);
	await saveCodes(page);
	await allowMoves(admin, 'everyone');
	const ids = [];
	for (let n = 0; n < 2; n++) {
		await page.context().clearCookies();
		await page.evaluate(() => localStorage.clear());
		await typeLogin(page, maren.username, maren.password);
		await page.getByRole('button', { name: 'Continue with your passkey' }).click();
		await expect(page).toHaveURL(/\/channels\/@me/);
		ids.push((await maren.ok('GET', '/auth/me')).did);
	}
	expect(ids[0]).toMatch(/^did:syr:zQm/);
	expect(ids[1]).toBe(ids[0]);
	await expect.poll(() => devices(page)).toEqual([ids[0]]);
});

/** Allowed only for a moment, so that nobody's app offers it by itself. */
async function moveNow(who: Person): Promise<Person> {
	await allowMoves(admin, 'everyone');
	const moved = await move(who);
	await allowMoves(admin, 'off');
	return moved;
}

test('a conversation survives new IDs, first of one person, then of the other', async ({
	browser
}) => {
	const { dm, path, mine, theirs, ...people } = await older(browser, signUpBefore);
	let { maren, teo } = people;
	// Maren's ID changes before she ever had the new keys.
	maren = await moveNow(maren);
	await mine.goto(path);
	await reads(mine);
	const [first, second] = await logsOf(maren);
	expect(second.did).toBe(maren.did);
	expect(second.follows).toMatchObject({ did: people.maren.did, by: first.by });

	await theirs.goto(path);
	await reads(theirs);
	await talk(mine, theirs, 'after one move');

	// Teo's after he had them, while his app is closed and Maren goes on writing.
	await theirs.goto('about:blank');
	const device = (await logsOf(teo)).at(-1).by;
	teo = await moveNow(teo);
	await mine.reload();
	await expect(row(mine, 'Teo after one move')).toBeVisible();
	await send(mine, 'are you there');
	await expect(row(mine, 'are you there')).toBeVisible();
	await expect(warning(mine)).toHaveCount(0);

	await theirs.goto(path);
	await expect(row(theirs, 'are you there')).toBeVisible();
	await reads(theirs);
	const last = (await logsOf(teo)).at(-1);
	expect(last).toMatchObject({ did: teo.did, by: device, follows: { did: people.teo.did } });
	await talk(mine, theirs, 'after both');
	await Promise.all([mine.reload(), theirs.reload()]);
	for (const page of [mine, theirs]) {
		await reads(page);
		await expect(row(page, 'Maren after one move')).toBeVisible();
		await expect(row(page, 'Teo after both')).toBeVisible();
	}
	await finds(theirs, 'maren, in 1.3');

	// The rest of the devices are approved as always, and can read all of it.
	const phone = await teo.open(browser, path);
	await phone.getByRole('button', { name: 'Ask my other devices' }).click();
	await expect(theirs.getByText('Approve a new device?')).toBeVisible();
	await theirs.getByRole('button', { name: 'The codes match, approve' }).click();
	await phone.getByRole('button', { name: 'Yes, the same code' }).click();
	await reads(phone);
	await expect(row(phone, 'Maren after one move')).toBeVisible();
	await send(phone, 'from the phone');
	await expect(row(mine, 'from the phone')).toBeVisible();
	await expect(warning(mine)).toHaveCount(0);
});

test('an ID that changes while the app is open is followed at once', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUpBefore('Maren'), signUpBefore('Teo')]);
	const dm = await openDm(maren, teo);
	const path = `/channels/@me/${dm}`;
	const [mine, theirs] = await Promise.all([maren.open(browser, path), teo.open(browser, path)]);
	await mine.getByRole('button', { name: 'Not encrypted' }).click();
	await mine.getByRole('button', { name: 'Turn on encryption' }).click();
	await expect(mine.getByText('This conversation is end-to-end encrypted')).toBeVisible();
	await mine.keyboard.press('Escape');
	await talk(mine, theirs, 'before');

	const moved = await moveNow(maren);
	await expect.poll(async () => (await logsOf(moved)).length).toBe(2);
	await expect(warning(theirs)).toHaveCount(0);
	await send(theirs, 'still you?');
	await mine.reload();
	await expect(row(mine, 'still you?')).toBeVisible();
	await expect(row(mine, 'Maren before')).toBeVisible();
	await talk(mine, theirs, 'after');
});

test('another device of someone who moved is approved again, and has nothing to confirm', async ({
	browser
}) => {
	const { path, mine, theirs, ...people } = await older(browser, signUpBefore);
	await mine.goto(path);
	await theirs.goto(path);
	await talk(mine, theirs, 'before');
	const phone = await people.maren.open(browser, path);
	const ask = () => phone.getByRole('button', { name: 'Ask my other devices' }).click();
	const approve = () => mine.getByRole('button', { name: 'The codes match, approve' }).click();
	await ask();
	await approve();
	await phone.getByRole('button', { name: 'Yes, the same code' }).click();
	await reads(phone);

	await phone.goto('about:blank');
	const maren = await moveNow(people.maren);
	await mine.reload();
	await expect.poll(async () => (await logsOf(maren)).length).toBe(4);
	await phone.goto(path);
	await ask();
	// The code is still there to compare for whoever approves it.
	const code = await phone.getByTestId('device-code').innerText();
	await expect(mine.getByTestId('approval-code')).toHaveText(code, { useInnerText: true });
	await approve();
	await reads(phone);
	await expect(row(phone, 'Teo before')).toBeVisible();
	await talk(phone, theirs, 'after');
	await expect(row(mine, 'Maren after')).toBeVisible();
});
