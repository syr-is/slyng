import { expect, test } from '@playwright/test';
import { row } from '../lib/ui';
import { makeServer, openDm, request, say, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';
import { isStored } from '../lib/storage';

const text = 'a file';
const file = { filename: 'plan.txt', mime_type: 'text/plain', size: text.length };

async function put(url: string) {
	const res = await fetch(url, {
		method: 'PUT',
		headers: { 'content-type': file.mime_type },
		body: text
	});
	expect(res.status).toBe(200);
}

/** A message with a file, and the file's address. */
async function sayWithFile(who: Person, channel_id: string, content: string) {
	const { upload_id, signed_url } = await who.ok('POST', '/uploads/presign', {
		...file,
		channel_id
	});
	await put(signed_url);
	const attachment = await who.ok('PATCH', `/uploads/${upload_id}/finalize`, {});
	await who.ok('POST', `/channels/${channel_id}/messages`, { content, attachments: [attachment] });
	return attachment.url as string;
}

/** Tables that still mention this person. */
async function mentioning(did: string): Promise<string[]> {
	const [info] = await sql('INFO FOR DB');
	const found: string[] = [];
	for (const table of Object.keys(info.tables)) {
		const [rows] = await sql<unknown[]>(`SELECT * FROM ${table}`);
		if (JSON.stringify(rows).includes(did)) found.push(table);
	}
	return found.sort();
}

test('deleting an account from settings removes it and its files', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(teo, [maren]);
	const { lounge } = space.channels;
	const own = await makeServer(maren);
	const dm = await openDm(maren, teo);
	await say(maren, lounge, 'See you Tuesday');
	const files = [
		await sayWithFile(maren, lounge, 'The plan'),
		await sayWithFile(maren, dm, 'Just for you')
	];
	files.push(await sayWithFile(maren, dm, ''));
	await maren.ok('POST', '/users/@me/friends', { user_id: teo.did });
	await teo.ok('POST', `/users/@me/friends/${encodeURIComponent(maren.did)}/accept`);
	const library = await maren.ok('POST', '/library/files/presign', file);
	await put(library.data.signed_url);
	files.push(library.data.signed_url.split('?')[0]);
	for (const url of files) expect(await isStored(url), url).toBe(true);

	const watching = await teo.open(browser, space.url('lounge'));
	await expect(row(watching, 'See you Tuesday')).toContainText('Maren');

	const page = await maren.open(browser, '/settings');
	await page.getByRole('button', { name: 'Security' }).click();
	await page.getByRole('button', { name: 'Delete account…' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('listitem')).toContainText('Tuesday Repair Club');
	expect((await maren.call('POST', '/account/deletion', { password: maren.password })).status).toBe(
		409
	);
	await maren.ok('DELETE', `/servers/${own.id}`);
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Delete account…' }).click();

	await dialog.getByLabel('Password').fill('not-my-password');
	await dialog.getByRole('button', { name: 'Delete my account' }).click();
	await expect(page.getByText('That password is wrong')).toBeVisible();
	await dialog.getByLabel('Password').fill(maren.password);
	await dialog.getByRole('button', { name: 'Make a copy first' }).click();
	const copy = dialog.getByRole('button', { name: 'Download', exact: true });
	await expect(copy).toBeVisible({ timeout: 20_000 });
	const download = page.waitForEvent('download');
	await copy.click();
	expect((await download).suggestedFilename()).toContain(maren.username);
	await page.screenshot({ path: test.info().outputPath('dialog.png') });
	await dialog.getByRole('button', { name: 'Delete my account' }).click();
	await expect(page).toHaveURL(/\/login/);
	await expect(page.getByText('Your account was deleted.')).toBeVisible();

	// The text stays, without a name or a file.
	await expect(row(watching, 'See you Tuesday')).toContainText('Deleted account');
	await expect(row(watching, 'The plan')).not.toContainText('plan.txt');
	for (const url of files) expect(await isStored(url), url).toBe(false);

	const inDm = JSON.stringify(await teo.ok('GET', `/channels/${dm}/messages`));
	expect(inDm).toContain('Just for you');
	expect(inDm).not.toContain('plan.txt');
	const { username, password, did } = maren;
	expect((await request('POST', '/auth/local/login', { username, password })).status).toBe(401);
	expect((await maren.call('GET', '/auth/me')).status).toBe(401);
	// What others said and saw, the log of who did what, and the bare DID.
	const allowed = ['audit_log', 'channel', 'channel_participant', 'idp_audit_log', 'message'];
	expect(await mentioning(did)).toEqual(expect.arrayContaining(['message', 'user']));
	expect(
		(await mentioning(did)).filter((t) => ![...allowed, 'user', 'server_invite'].includes(t))
	).toEqual([]);
	const [[user]] = await sql(`SELECT * OMIT id FROM user WHERE did = '${did}'`);
	expect(Object.keys(user).sort()).toEqual(['did', 'syr_instance_url', 'updated_at']);
});

test('messages can be erased along with the account', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const { lounge } = (await makeServer(teo, [maren])).channels;
	const dm = await openDm(maren, teo);
	await say(maren, lounge, 'forget this');
	await say(maren, dm, 'and this');
	await say(teo, dm, 'I remember');
	const { password } = maren;
	await maren.ok('POST', '/account/deletion', { password, delete_messages: true });

	const [rows] = await sql(`SELECT content, deleted FROM message WHERE sender_id = '${maren.did}'`);
	expect(rows).toEqual([
		{ content: '', deleted: true },
		{ content: '', deleted: true }
	]);
	const left = await teo.ok('GET', `/channels/${dm}/messages`);
	expect(JSON.stringify(left)).toContain('I remember');
	expect(JSON.stringify(left)).not.toContain('and this');
});

test('an identity that moved keeps what it does here from its new home', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(teo, [maren]);
	const { lounge } = space.channels;
	const old = await request('POST', '/auth/local/login', {
		username: maren.username,
		password: maren.password
	});
	const exchanged = await request('POST', '/auth/exchange', { code: old.body.bridge });
	// The first sign-in becomes one made through another server.
	const [[first]] = await sql(
		`SELECT id, created_at FROM platform_session WHERE did = '${maren.did}' ORDER BY created_at ASC`
	);
	await sql(`UPDATE ${first.id} SET syr_instance_url = 'https://new-home.example'`);
	const url = await sayWithFile(maren, lounge, 'still here');

	const { status } = await request(
		'POST',
		'/account/deletion',
		{ password: maren.password },
		exchanged.body.session
	);
	expect(status).toBe(201);
	expect((await request('GET', '/auth/me', undefined, exchanged.body.session)).status).toBe(401);
	expect(await maren.ok('GET', '/auth/me')).toMatchObject({
		syr_instance_url: 'https://new-home.example'
	});
	await say(maren, lounge, 'carrying on');
	expect((await fetch(url)).status).toBe(200);
	const [accounts] = await sql(`SELECT * FROM local_account WHERE did = '${maren.did}'`);
	expect(accounts).toEqual([]);
});
