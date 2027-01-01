import { expect, test, type Page } from '@playwright/test';
import { API_URL } from '../lib/env';
import { makeServer, openDm, Person, request, say, signUp } from '../lib/people';
import { sql } from '../lib/server';
import { row, send } from '../lib/ui';

const actionsOf = async (did: string) =>
	(await sql(`SELECT * FROM signed_action WHERE did = '${did}' ORDER BY created_at`))[0] as any[];
const grantsOf = async (did: string) =>
	(await sql(`SELECT * FROM key_grant WHERE did = '${did}' ORDER BY created_at`))[0] as any[];
const record = (id: string) => id.replace(/:(.*)/, ':`$1`');

/** The app makes the key while it starts, and the site signs until then. */
const hasKey = (who: Person, count = 1) =>
	expect.poll(async () => (await grantsOf(who.did)).filter((g) => !g.ended_at).length).toBe(count);

async function whoSigned(page: Page, text: string) {
	await row(page, text).hover();
	await row(page, text).getByTitle('Who signed this').click();
	const dialog = page.getByTestId('signature');
	await expect(dialog).not.toContainText('Loading');
	return dialog;
}

async function shot(page: Page, name: string) {
	await page.waitForTimeout(300);
	await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
}

test('a device signs what someone writes, and everyone can see that', async ({ browser }) => {
	const [ines, ben] = await Promise.all([signUp('Ines'), signUp('Ben')]);
	const space = await makeServer(ines, [ben]);
	const old = await say(ines, space.channels.lounge, 'From long ago');
	await sql(`UPDATE ${record(old.id)} SET action_id = NONE`);
	await say(ines, space.channels.lounge, 'From another app');
	const mine = await ines.open(browser, space.url('lounge'));
	await hasKey(ines);
	// What the site signed before that isn't what this is about.
	await send(mine, 'The library opens at nine');
	await expect(row(mine, 'opens at nine')).toBeVisible();
	const first = (await actionsOf(ines.did)).at(-1);
	expect(first).toMatchObject({
		holder_kind: 'device',
		statement: {
			action: 'messages.send',
			target: { server: space.id, channel: space.channels.lounge }
		}
	});
	expect(first.salt).toBeTruthy();

	let dialog = await whoSigned(mine, 'opens at nine');
	await expect(dialog).toContainText('Signed by you, on your own device.');
	await expect(dialog.getByRole('button', { name: 'Sign out' })).toBeVisible();
	await shot(mine, 'mine');
	await mine.keyboard.press('Escape');

	// An edit follows the message, and what the older text was can't be tried out anymore.
	await row(mine, 'opens at nine').hover();
	await row(mine, 'opens at nine').getByTitle('Edit').click();
	await mine.locator('textarea').fill('The library opens at ten');
	await mine.keyboard.press('Enter');
	await expect(row(mine, 'opens at ten')).toBeVisible();
	const edit = (await actionsOf(ines.did)).at(-1);
	expect(edit).toMatchObject({ holder_kind: 'device', subject: first.subject });
	const [[stored]] = await sql(`SELECT * FROM ${record(first.subject)}`);
	expect(stored.action_id).toBe(edit.action_id);
	await expect
		.poll(async () => (await actionsOf(ines.did)).map((a) => [a.action_id, !!a.salt]))
		.toContainEqual([first.action_id, false]);

	const theirs = await ben.open(browser, space.url('lounge'), {
		viewport: { width: 390, height: 800 },
		hasTouch: true,
		isMobile: true,
		colorScheme: 'dark'
	});
	await row(theirs, 'opens at ten').getByText('opens at ten').tap();
	await row(theirs, 'opens at ten').getByTitle('Who signed this').tap();
	dialog = theirs.getByTestId('signature');
	await expect(dialog).toContainText('Signed by Ines, on their own device.');
	await expect(dialog).toContainText('A device of Ines');
	await expect(dialog.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
	await dialog.getByText('Details').tap();
	await expect(dialog.getByRole('button', { name: 'Copy proof' })).toBeVisible();
	await shot(theirs, 'theirs');

	dialog = await whoSigned(mine, 'From another app');
	await expect(dialog).toContainText(/Signed by localhost:\d+ for you\./);
	await mine.keyboard.press('Escape');
	dialog = await whoSigned(mine, 'From long ago');
	await expect(dialog).toContainText('Not signed.');
	await mine.keyboard.press('Escape');

	await row(mine, 'opens at ten').hover();
	await row(mine, 'opens at ten').getByTitle('Delete').click();
	await row(mine, 'opens at ten').getByTitle('Confirm delete').click();
	await expect(row(mine, 'opens at ten')).toHaveCount(0);
	expect((await actionsOf(ines.did)).at(-1)).toMatchObject({
		holder_kind: 'device',
		subject: first.subject
	});

	// Nobody who can't read the channel learns anything.
	const stranger = await signUp('Sam');
	const path = `/channels/${space.channels.lounge}/messages/${old.id}/signature`;
	expect((await stranger.call('GET', path)).status).toBe(403);
});

test('a wrong signature is refused, and the app sends again without it', async ({ browser }) => {
	const ines = await signUp('Ines');
	const space = await makeServer(ines);
	const path = `/channels/${space.channels.lounge}/messages`;
	const res = await fetch(`${API_URL}/api${path}`, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			authorization: `Bearer ${ines.token}`,
			'syr-action': 'bm90aGluZw'
		},
		body: JSON.stringify({ content: 'Forged' })
	});
	expect(res.status).toBe(400);
	expect(await res.json()).toMatchObject({ code: 'action_invalid' });
	expect(await ines.ok('GET', path)).toEqual([]);

	const page = await ines.open(browser, space.url('lounge'));
	await hasKey(ines);
	const [grant] = await grantsOf(ines.did);
	await sql(`UPDATE key_grant SET ended_at = time::now() WHERE grant_id = '${grant.grant_id}'`);
	await send(page, 'Still gets through');
	await expect(row(page, 'Still gets through')).toBeVisible();
	expect((await actionsOf(ines.did)).at(-1).holder_kind).toBe('site');
	// It made itself a new one meanwhile.
	await hasKey(ines);
	await expect(async () => {
		await send(page, 'Signed again');
		expect((await actionsOf(ines.did)).at(-1).holder_kind).toBe('device');
	}).toPass();
});

test('direct messages are signed too, without a proof to pass on', async ({ browser }) => {
	const [ines, ben] = await Promise.all([signUp('Ines'), signUp('Ben')]);
	const dm = await openDm(ines, ben);
	const mine = await ines.open(browser, `/channels/@me/${dm}`);
	const theirs = await ben.open(browser, `/channels/@me/${dm}`);
	await Promise.all([hasKey(ines), hasKey(ben)]);
	await send(mine, 'See you on Monday');
	const last = async () => (await actionsOf(ines.did)).at(-1);
	await expect.poll(async () => (await last())?.holder_kind).toBe('device');
	expect((await last()).statement).toMatchObject({ action: 'dms.send', target: { channel: dm } });
	const dialog = await whoSigned(theirs, 'See you on Monday');
	await expect(dialog).toContainText('Signed by Ines, on their own device.');
	await dialog.getByText('Details').click();
	await expect(dialog.getByRole('button', { name: 'Copy proof' })).toHaveCount(0);
	await theirs.keyboard.press('Escape');
	const [{ id }] = await ben.ok('GET', `/channels/${dm}/messages`);
	const { signature } = await ben.ok('GET', `/channels/${dm}/messages/${id}/signature`);
	expect(signature).toMatchObject({ result: 'verified', proof: null, salt: null });

	// The encrypted text is what is signed then.
	await mine.getByRole('button', { name: 'Not encrypted' }).click();
	await mine.getByRole('button', { name: 'Turn on encryption' }).click();
	await expect(mine.getByText('This conversation is end-to-end encrypted')).toBeVisible();
	await mine.keyboard.press('Escape');
	await send(mine, 'Only for you');
	await expect(row(theirs, 'Only for you')).toBeVisible();
	expect((await ben.ok('GET', `/channels/${dm}/messages`)).at(-1).encrypted).toBeTruthy();
	const sealed = await whoSigned(theirs, 'Only for you');
	await expect(sealed).toContainText('Signed by Ines, on their own device.');
	expect((await last()).holder_kind).toBe('device');
});

test('moderation is signed, and the audit log says by whom', async ({ browser }) => {
	const [ines, teo] = await Promise.all([signUp('Ines'), signUp('Teo')]);
	const space = await makeServer(ines, [teo]);
	await say(teo, space.channels.lounge, 'I know a shortcut');
	const page = await ines.open(browser, space.url('lounge'));
	await hasKey(ines);
	await row(page, 'a shortcut').hover();
	await row(page, 'a shortcut').getByTitle('Pin', { exact: true }).click();
	await row(page, 'a shortcut').getByTitle('Unpin').click();
	const said = async () =>
		(await actionsOf(ines.did)).map((a) => [a.holder_kind, a.statement.action]);
	await expect.poll(said).toEqual([
		['device', 'messages.moderate'],
		['device', 'messages.moderate']
	]);

	await row(page, 'a shortcut').getByText('Teo').first().click();
	await page.getByRole('button', { name: 'Moderation View' }).click();
	await page.getByRole('button', { name: 'Time out…' }).click();
	await page.getByLabel('Reason (optional)').fill('Cooling off');
	await page.getByRole('button', { name: 'Time out', exact: true }).click();
	await expect(page.getByText('Timed out until')).toBeVisible();
	expect((await said()).at(-1)).toEqual(['device', 'members.moderate']);

	// What goes through the API without a signature is signed by the site.
	const member = `/servers/${space.id}/members/${teo.did}`;
	await ines.ok('PUT', `${member}/mute`);
	await ines.ok('DELETE', `${member}?delete_seconds=3600`);
	await ines.ok('POST', `/servers/${space.id}/bans`, { user_id: teo.did, reason: 'Spam' });
	await ines.ok('DELETE', `/servers/${space.id}/bans/${teo.did}`);
	expect((await said()).slice(3)).toEqual(Array(4).fill(['site', 'members.moderate']));
	const { items } = await ines.ok('GET', `/servers/${space.id}/audit-log`);
	const signed = items.filter((i: any) => /^(member|message)_/.test(i.action));
	expect(signed.length).toBe(6);
	for (const entry of signed) {
		const { signature } = await ines.ok(
			'GET',
			`/servers/${space.id}/audit-log/${entry.id}/signature`
		);
		expect(signature, entry.action).toMatchObject({ result: 'verified', did: ines.did });
		expect(signature.proof.action.signature).toMatch(/^z/);
	}
	const path = `/servers/${space.id}/audit-log/${signed[0].id}/signature`;
	expect((await teo.call('GET', path)).status).toBe(403);

	await page.goto(`/channels/${space.id}/audit-log`);
	const entry = page.locator('div.rounded-md', { hasText: 'Timed out member' }).last();
	await entry.getByRole('button', { name: 'Who signed this' }).click();
	await expect(page.getByTestId('signature')).toContainText('Signed by you, on your own device.');
	await shot(page, 'audit');
});

test('devices are listed, and ending one signs it out', async ({ browser }) => {
	const ines = await signUp('Ines');
	const login = await request('POST', '/auth/local/login', {
		username: ines.username,
		password: ines.password
	});
	const { body } = await request('POST', '/auth/exchange', { code: login.body.bridge });
	const again = new Person('Ines', ines.username, ines.password, ines.did, body.session);
	const space = await makeServer(ines);
	const laptop = await ines.open(browser, '/settings');
	const phone = await again.open(browser, space.url('lounge'));
	await hasKey(ines, 2);
	await send(phone, 'Written on the phone');

	await laptop.getByRole('button', { name: 'Security' }).click();
	const list = laptop.getByRole('list', { name: 'Devices that sign for you' });
	await expect(list.getByRole('listitem')).toHaveCount(2);
	await expect(list).toContainText('This device');
	await shot(laptop, 'devices');
	await list.getByRole('button', { name: /^End / }).click();
	await laptop.getByRole('dialog').getByRole('button', { name: 'End' }).click();
	await expect(list.getByRole('listitem')).toHaveCount(1);
	await expect(phone).toHaveURL(/\/login/);
	expect((await again.call('GET', '/connections/devices')).status).toBe(403);
	expect((await ines.call('GET', '/connections/devices')).status).toBe(200);

	// It was fine when it was written.
	await laptop.goto(space.url('lounge'));
	const dialog = await whoSigned(laptop, 'Written on the phone');
	await expect(dialog).toContainText('Signed by you, on your own device.');
	await expect(dialog).toContainText('after this');
	await laptop.keyboard.press('Escape');

	// Deleting the account leaves nothing.
	await ines.ok('DELETE', `/servers/${space.id}`);
	await ines.ok('POST', '/account/deletion', { password: ines.password, delete_messages: false });
	for (const table of ['key_grant', 'key_revocation', 'signed_action']) {
		expect((await sql(`SELECT * FROM ${table} WHERE did = '${ines.did}'`))[0]).toEqual([]);
	}
});
