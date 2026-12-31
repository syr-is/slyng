import { expect, test, type Browser, type Page } from '@playwright/test';
import { changeId, olderConversation, record } from '../lib/older-conversation';
import { openDm, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';
import { row, send } from '../lib/ui';

const composer = (page: Page) => page.getByRole('textbox', { name: /^Message / });
const warning = (page: Page) => page.getByText('security code changed');

const logsOf = async ({ did }: Person) =>
	(await sql(`SELECT * FROM device_log WHERE did = '${did}' ORDER BY generation, seq`))[0].map(
		({ body, generation }: { body: string; generation: number }) => ({
			...JSON.parse(body),
			generation
		})
	);
const keysOf = async ({ did }: Person): Promise<{ sealed: string; epoch: number }[]> =>
	(await sql(`SELECT sealed, epoch FROM conversation_key WHERE did = '${did}' ORDER BY epoch`))[0];

/** What the browser keeps under someone's name, apart from keys that can't be looked at. */
const deviceIn = (page: Page, did: string) =>
	page.evaluate(async (did) => {
		const request = indexedDB.open('slyng-encryption');
		await new Promise((done) => (request.onsuccess = done));
		const get = request.result.transaction('devices').objectStore('devices').get(did);
		await new Promise((done) => (get.onsuccess = done));
		request.result.close();
		const { id, kem_key, kemPrivate, next } = get.result ?? {};
		return { id, kem: !!kem_key, readable: kemPrivate?.lock.extractable, waiting: !!next };
	}, did);

async function older(browser: Browser) {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const dm = await openDm(maren, teo);
	const pages = await olderConversation(browser, maren, teo, dm);
	return { maren, teo, dm, path: `/channels/@me/${dm}`, ...pages };
}

async function reads(page: Page) {
	await expect(row(page, 'Maren, in 1.3')).toBeVisible();
	await expect(row(page, 'Teo, in 1.3')).toBeVisible();
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: /map\.txt/ }).click();
	const chunks: Buffer[] = [];
	for await (const chunk of await (await download).createReadStream()) chunks.push(chunk as Buffer);
	expect(Buffer.concat(chunks).toString()).toBe('dig here');
}

async function finds(page: Page, text: string) {
	await page.getByRole('button', { name: 'Search this conversation' }).click();
	await page.getByRole('textbox', { name: 'Search this conversation' }).fill(text);
	const results = page.getByRole('list', { name: 'Results' }).getByRole('button');
	await expect(results).toHaveCount(1);
	await page.keyboard.press('Escape');
}

/** Both write, and both read it, without anybody being warned. */
async function talk(mine: Page, theirs: Page, about: string) {
	await send(mine, `Maren ${about}`);
	await expect(row(theirs, `Maren ${about}`)).toBeVisible();
	await send(theirs, `Teo ${about}`);
	await expect(row(mine, `Teo ${about}`)).toBeVisible();
	for (const page of [mine, theirs]) {
		await expect(warning(page)).toHaveCount(0);
		await expect(page.getByText("couldn't be verified")).toHaveCount(0);
	}
}

test('a conversation from 1.3 goes on with the new keys, once both have them', async ({
	browser
}) => {
	const { maren, teo, dm, path, mine, theirs } = await older(browser);
	const [before] = await keysOf(maren);
	expect(before.sealed.length).toBeLessThan(200);

	// Maren is first. She can read, but writing would leave her old keys in use.
	await mine.goto(path);
	await reads(mine);
	await expect(mine.getByText(/doesn't have theirs yet/)).toBeVisible();
	await expect(composer(mine)).toHaveCount(0);
	await mine.screenshot({ path: test.info().outputPath('waiting.png') });
	await mine.setViewportSize({ width: 390, height: 844 });
	await mine.emulateMedia({ colorScheme: 'dark' });
	await expect(row(mine, 'Maren, in 1.3')).toBeVisible();
	await mine.screenshot({ path: test.info().outputPath('waiting-phone.png') });
	await mine.setViewportSize({ width: 1280, height: 720 });
	const [first, second] = await logsOf(maren);
	expect(second.follows).toMatchObject({ did: maren.did, by: first.by });
	expect(second.add.kem_key).toHaveLength(1579);
	const [after, ...more] = await keysOf(maren);
	expect(more).toEqual([]);
	expect(after.sealed).toHaveLength(1531);
	expect(await deviceIn(mine, maren.did)).toEqual({
		id: second.by,
		kem: true,
		readable: false,
		waiting: false
	});

	// Nothing to press: as soon as Teo's app opens, both can go on.
	await theirs.goto(path);
	await reads(theirs);
	await expect(composer(mine)).toBeVisible();
	await talk(mine, theirs, 'now');
	for (const who of [maren, teo]) {
		for (const { sealed } of await keysOf(who)) expect(sealed).toHaveLength(1531);
	}
	expect((await maren.ok('GET', `/channels/${dm}/encryption`)).epochs).toHaveLength(2);
	await mine.reload();
	await reads(mine);
	await expect(row(mine, 'Teo now')).toBeVisible();
	await finds(mine, 'teo, in 1.3');

	// Back to before: the server shows only what there was in 1.3.
	await sql(`DELETE device_log WHERE did = '${teo.did}' AND generation = 2 AND seq >= 0`);
	await mine.reload();
	await expect(row(mine, 'Teo now')).toBeVisible();
	await send(mine, 'not the old way');
	await expect(mine.getByText("Couldn't agree on a key with the server")).toBeVisible();
	expect((await maren.ok('GET', `/channels/${dm}/encryption`)).epochs).toHaveLength(2);
	const [rows] = await sql(`SELECT id FROM message WHERE channel_id = ${record(dm)}`);
	expect(rows).toHaveLength(4);
});

test('an app from before 1.4 is told to update, whatever it tries', async ({ browser }) => {
	const { maren, teo, dm, mine, epoch } = await older(browser);
	const { by } = JSON.parse(epoch.body);
	const [entry] = await logsOf(maren);
	const old = await mine.evaluate(
		async ([did, channel, head]) => {
			const { old, device } = window as any;
			const other = await old.device();
			const add = await old.entry(device, did, head, { add: other });
			const { key, ...second } = await old.epoch(device, channel, 2, [head, head], [device]);
			return {
				keys: { seal_key: other.seal_key, sign_key: other.sign_key },
				first: (await old.entry(other, did, null, { add: other })).signed,
				add: add.signed,
				remove: (await old.entry(device, did, head, { remove: device.id })).signed,
				epoch: second,
				message: await old.message(device, did, { body: second.body, key }, 'hello')
			};
		},
		[maren.did, dm, JSON.parse(epoch.body).heads[0]] as const
	);
	expect(entry.by).toBe(by);
	const name = 'Older app';
	const attempts: [string, unknown][] = [
		['/encryption/devices', { entry: old.first, name, reset: true }],
		['/encryption/devices/requests', { ...old.keys, name }],
		['/encryption/devices/approve', { entry: old.add, keys: [], held: 1, handover: 'x' }],
		['/encryption/devices/remove', { entry: old.remove }],
		[`/channels/${dm}/encryption`, old.epoch],
		[`/channels/${dm}/messages`, { encrypted: { ...old.message, epoch: 1 } }]
	];
	// While her account is as 1.3 left it, and after another app of hers moved on.
	for (const moved of [false, true]) {
		if (moved) {
			const tab = await mine.context().newPage();
			await tab.goto('/channels/@me');
			await expect.poll(async () => (await logsOf(maren)).length).toBe(2);
		}
		for (const [path, body] of attempts) {
			const { status, body: answer } = await maren.call('POST', path, body);
			expect([path, status, answer.message]).toEqual([
				path,
				400,
				'Update Slyng to use encrypted messages. In a browser, reload the page.'
			]);
		}
	}
	expect(await logsOf(maren)).toHaveLength(2);
	expect(await logsOf(teo)).toHaveLength(1);
	expect((await maren.ok('GET', `/channels/${dm}/encryption`)).epochs).toHaveLength(1);
});

test('a conversation survives new IDs, first of one person, then of the other', async ({
	browser
}) => {
	const { dm, path, mine, theirs, ...people } = await older(browser);
	let { maren, teo } = people;
	// Maren's ID changes before she ever had the new keys.
	maren = await changeId(maren);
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
	teo = await changeId(teo);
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
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const dm = await openDm(maren, teo);
	const path = `/channels/@me/${dm}`;
	const [mine, theirs] = await Promise.all([maren.open(browser), teo.open(browser)]);
	const announce: ((from: string, to: string) => void)[] = [];
	for (const page of [mine, theirs]) {
		await page.routeWebSocket(/\/ws/, (ws) => {
			ws.connectToServer();
			announce.push((from, to) => ws.send(JSON.stringify({ op: 76, d: { from, to } })));
		});
		await page.goto(path);
	}
	await mine.getByRole('button', { name: 'Not encrypted' }).click();
	await mine.getByRole('button', { name: 'Turn on encryption' }).click();
	await expect(mine.getByText('This conversation is end-to-end encrypted')).toBeVisible();
	await mine.keyboard.press('Escape');
	await talk(mine, theirs, 'before');

	const moved = await changeId(maren);
	for (const tell of announce) tell(maren.did, moved.did);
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
	const { path, mine, theirs, ...people } = await older(browser);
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
	const maren = await changeId(people.maren);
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

test('the server cannot pass somebody else off as a person who moved', async ({ browser }) => {
	const [maren, teo, mallory] = await Promise.all(
		['Maren', 'Teo', 'Mallory'].map((n) => signUp(n))
	);
	const dm = await openDm(maren, teo);
	const path = `/channels/@me/${dm}`;
	const [mine, theirs] = await Promise.all([maren.open(browser, path), teo.open(browser, path)]);
	await expect.poll(async () => (await logsOf(teo)).length).toBe(1);
	const hers = await mallory.open(browser);
	await expect.poll(async () => (await logsOf(mallory)).length).toBe(1);
	await mine.getByRole('button', { name: 'Not encrypted' }).click();
	await mine.getByRole('button', { name: 'Turn on encryption' }).click();
	await expect(mine.getByText('This conversation is end-to-end encrypted')).toBeVisible();
	await mine.keyboard.press('Escape');
	await talk(mine, theirs, 'alone');

	// Mallory takes Teo's place, and the server claims that Teo became her.
	await sql(`UPDATE channel_participant SET user_id = '${mallory.did}' WHERE user_id = '${teo.did}';
		UPDATE channel SET dm_pair = string::replace(dm_pair, '${teo.did}', '${mallory.did}') WHERE id = ${record(dm)};
		CREATE identity_alias SET did = '${teo.did}', to = '${mallory.did}', created_at = time::now()`);
	await mine.reload();
	await expect(warning(mine)).toBeVisible();
	await expect(composer(mine)).toHaveCount(0);
	expect(await keysOf(mallory)).toEqual([]);

	// Without the claim, it isn't even the same conversation.
	await sql(`DELETE identity_alias WHERE did = '${teo.did}'`);
	await mine.reload();
	await expect(mine.getByText('not with who it seems to be')).toBeVisible();
	await expect(composer(mine)).toHaveCount(0);
	await hers.close();
});

test('two tabs and an interrupted move end in one new log', async ({ browser }) => {
	const { maren, teo, path, mine, theirs } = await older(browser);
	// The server takes the new log, but the answer never arrives.
	let cut = true;
	await mine.route('**/encryption/devices', async (route) => {
		if (route.request().method() !== 'POST' || !cut) return route.fallback();
		await route.fetch();
		cut = false;
		await route.abort();
	});
	await mine.goto(path);
	await expect.poll(async () => (await logsOf(maren)).length).toBe(2);
	await mine.reload();
	await reads(mine);
	expect(await logsOf(maren)).toHaveLength(2);

	await theirs.route('**/blank', (route) => route.fulfill({ contentType: 'text/html', body: ' ' }));
	const tab = await theirs.context().newPage();
	await Promise.all([theirs.goto(path), tab.goto(path)]);
	for (const page of [theirs, tab]) await reads(page);
	expect(await logsOf(teo)).toHaveLength(2);
	await talk(mine, tab, 'in one piece');
	await expect(row(theirs, 'Maren in one piece')).toBeVisible();
});
