import { expect, test, type Browser, type Page } from '@playwright/test';
import { openDm, say, signUp, type Person } from '../lib/people';
import { pushService } from '../lib/push';
import { sql } from '../lib/server';
import { row, send } from '../lib/ui';
import { wav } from '../lib/wav';

async function shot(page: Page, name: string) {
	// Once dialogs have faded in.
	await page.waitForTimeout(300);
	await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
}

/** What the database holds for a conversation, oldest first. */
const rowsIn = async (dm: string) =>
	(await sql(`SELECT * FROM message WHERE channel_id = ${record(dm)} ORDER BY created_at`))[0];
const record = (id: string) => id.replace(/:(.*)/, ':`$1`');

async function turnOn(page: Page) {
	await page.getByRole('button', { name: 'Not encrypted' }).click();
	await page.getByRole('button', { name: 'Turn on encryption' }).click();
	await expect(page.getByText('This conversation is end-to-end encrypted')).toBeVisible();
}

async function codeIn(page: Page, id: string) {
	await expect(page.getByTestId(id)).toBeVisible();
	return page.getByTestId(id).locator('span').allInnerTexts();
}

/** Maren and Teo, each on one device, in an encrypted conversation. */
async function encrypted(browser: Browser) {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const dm = await openDm(maren, teo);
	const path = `/channels/@me/${dm}`;
	const [mine, theirs] = await Promise.all([maren.open(browser, path), teo.open(browser, path)]);
	await expect(theirs.getByRole('button', { name: 'Not encrypted' })).toBeVisible();
	await turnOn(mine);
	await mine.keyboard.press('Escape');
	await expect(theirs.getByRole('button', { name: 'Encrypted', exact: true })).toBeVisible();
	return { maren, teo, dm, path, mine, theirs };
}

const devicesOf = (who: Person) =>
	sql(`SELECT * FROM device_log WHERE did = '${who.did}' ORDER BY generation, seq`).then(
		([rows]) => rows as { body: string; device: string }[]
	);

/** Asks on a new device, approves on the old one, and confirms on the new one. */
async function approve(fresh: Page, old: Page) {
	await fresh.getByRole('button', { name: 'Ask my other devices' }).click();
	await expect(old.getByText('Approve a new device?')).toBeVisible();
	const code = await codeIn(old, 'approval-code');
	expect(code.join('')).toMatch(/^\d{20}$/);
	await expect.poll(() => codeIn(fresh, 'device-code')).toEqual(code);
	await shot(old, 'approve');
	await shot(fresh, 'waiting');
	await old.getByRole('button', { name: 'The codes match, approve' }).click();
	await fresh.getByRole('button', { name: 'Yes, the same code' }).click();
}

test('two people turn on encryption, and the server only keeps ciphertext', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const dm = await openDm(maren, teo);
	const path = `/channels/@me/${dm}`;
	await say(teo, dm, 'said in the open');

	const mine = await maren.open(browser, path);
	await mine.getByRole('button', { name: 'Not encrypted' }).click();
	await expect(mine.getByText('Teo has no device for encrypted messages yet')).toBeVisible();

	// The open dialog follows as soon as Teo has a device.
	const theirs = await teo.open(browser, path);
	await expect(mine.getByRole('button', { name: 'Turn on encryption' })).toBeVisible();
	await shot(mine, 'turn-on');
	await mine.getByRole('button', { name: 'Turn on encryption' }).click();
	const code = await codeIn(mine, 'conversation-code');
	expect(code.join('')).toMatch(/^\d{30}$/);
	await shot(mine, 'code');
	await mine.keyboard.press('Escape');

	const push = await pushService();
	await teo.ok('POST', '/notifications/push', push.subscription);
	await sql(`UPDATE user SET notification_previews = true WHERE did = '${teo.did}'`);

	// The other side follows without a reload, and sees the same code.
	await theirs.getByRole('button', { name: 'Encrypted', exact: true }).click();
	expect(await codeIn(theirs, 'conversation-code')).toEqual(code);
	await theirs.keyboard.press('Escape');
	await send(mine, 'the spare key is under the fern');
	await expect(row(theirs, 'under the fern')).toBeVisible();
	await send(theirs, 'found it, thanks');
	await expect(row(mine, 'found it')).toBeVisible();
	await expect(row(theirs, 'said in the open').getByText('Not encrypted')).toBeVisible();

	await expect.poll(() => push.received.length).toBe(1);
	expect(push.received[0].body).toBe('New message');
	expect(JSON.stringify(push.received)).not.toContain('fern');
	push.close();

	// Edits, replies and reactions.
	await row(mine, 'under the fern').hover();
	await row(mine, 'under the fern').getByTitle('Edit').click();
	await mine.locator('[data-message-id] textarea').fill('the spare key is under the cactus');
	await mine.keyboard.press('Enter');
	await expect(row(theirs, 'under the cactus')).toBeVisible();
	await expect(theirs.getByText('under the fern')).toHaveCount(0);
	await row(theirs, 'under the cactus').hover();
	await row(theirs, 'under the cactus').getByTitle('Reply').click();
	await send(theirs, 'ouch');
	await expect(row(mine, 'ouch')).toContainText('under the cactus');

	const rows = await rowsIn(dm);
	expect(rows).toHaveLength(4);
	const served = await maren.ok('GET', `/channels/${dm}/messages`);
	for (const place of [JSON.stringify(rows), JSON.stringify(served)]) {
		for (const secret of ['spare key', 'fern', 'cactus', 'found it', 'ouch']) {
			expect(place).not.toContain(secret);
		}
	}

	// Plain text no longer gets in, not even as an edit.
	expect((await maren.call('POST', `/channels/${dm}/messages`, { content: 'hi' })).status).toBe(
		400
	);
	const [first] = served.filter((m: { sender_id: string }) => m.sender_id === teo.did);
	const edit = { content: 'changed' };
	expect((await teo.call('PATCH', `/channels/${dm}/messages/${first.id}`, edit)).status).toBe(400);

	// Everything opens again after a reload.
	await theirs.reload();
	await expect(row(theirs, 'under the cactus')).toBeVisible();
	await shot(theirs, 'conversation');
	await theirs.setViewportSize({ width: 390, height: 844 });
	await expect(row(theirs, 'under the cactus')).toBeVisible();
	await expect(theirs.getByRole('button', { name: 'Start call' })).toBeInViewport({ ratio: 1 });
	await shot(theirs, 'conversation-phone');
	await theirs.getByRole('button', { name: 'Encrypted', exact: true }).click();
	await shot(theirs, 'code-phone');

	const outsider = await signUp('Sam');
	const refused = await outsider.call('GET', `/channels/${dm}/encryption`);
	expect(refused.status).toBeGreaterThanOrEqual(403);
	expect(refused.status).toBeLessThan(500);
});

test('files are encrypted before they leave the browser', async ({ browser }) => {
	const { dm, mine, theirs } = await encrypted(browser);
	const png = Buffer.from(
		await mine.evaluate(() => {
			const canvas = document.createElement('canvas');
			canvas.width = 320;
			canvas.height = 200;
			const context = canvas.getContext('2d')!;
			context.fillStyle = 'teal';
			context.fillRect(0, 0, 320, 200);
			return canvas.toDataURL('image/png').split(',')[1];
		}),
		'base64'
	);
	const note = Buffer.from('dig two metres north of the fern');
	const stored: { url: string; filename: string; mime_type: string }[] = [];
	mine.on('response', async (res) => {
		if (/\/uploads\/.*\/finalize$/.test(res.url()) && res.status() === 200) {
			stored.push(await res.json());
		}
	});
	await mine.locator('input[type=file]').setInputFiles([
		{ name: 'garden.png', mimeType: 'image/png', buffer: png },
		{ name: 'map.txt', mimeType: 'text/plain', buffer: note },
		{ name: 'owl.wav', mimeType: 'audio/wav', buffer: wav(2) }
	]);
	await expect(mine.getByText('Ready')).toHaveCount(3);
	await send(mine, 'where to dig');

	const picture = row(theirs, 'where to dig').getByRole('img', { name: 'garden.png' });
	await expect(picture).toHaveAttribute('src', /^blob:/);
	await expect
		.poll(() => picture.evaluate((img) => (img as HTMLImageElement).naturalWidth))
		.toBe(320);
	const sound = theirs.getByRole('group', { name: 'Sound: owl.wav' });
	await sound.getByRole('button', { name: 'Play' }).click();
	await expect(sound).toContainText('0:02');
	await expect(sound.locator('audio')).toHaveAttribute('src', /^blob:/);
	const download = theirs.waitForEvent('download');
	await theirs.getByRole('button', { name: /map\.txt/ }).click();
	const file = await download;
	expect(file.suggestedFilename()).toBe('map.txt');
	const chunks: Buffer[] = [];
	for await (const chunk of await file.createReadStream()) chunks.push(chunk as Buffer);
	expect(Buffer.concat(chunks).equals(note)).toBe(true);
	await shot(theirs, 'files');

	expect(stored).toHaveLength(3);
	for (const { url, filename, mime_type } of stored) {
		expect(filename).toBe('encrypted');
		expect(mime_type).toBe('application/octet-stream');
		const bytes = Buffer.from(await (await fetch(url)).arrayBuffer());
		expect(bytes.length).toBeGreaterThan(note.length);
		expect(bytes.includes(note)).toBe(false);
		expect(bytes.includes(png.subarray(0, 16))).toBe(false);
	}
	const rows = await rowsIn(dm);
	expect(rows).toHaveLength(1);
	expect(JSON.stringify(rows)).not.toContain('garden.png');
});

test('search looks through the whole history on the device', async ({ browser }) => {
	// Writing all of it takes most of a minute on a slow computer.
	test.setTimeout(120_000);
	const { mine, theirs } = await encrypted(browser);
	await send(mine, 'the very first word is Marmalade');
	await expect(row(theirs, 'Marmalade')).toBeVisible();
	// Two pages back.
	for (let i = 0; i < 60; i++) await send(mine, `filler ${i}`);
	await expect(row(theirs, 'filler 59')).toBeVisible({ timeout: 30_000 });
	await theirs.reload();
	await expect(row(theirs, 'filler 59')).toBeVisible();
	await expect(theirs.getByText('Marmalade')).toHaveCount(0);

	await theirs.getByRole('button', { name: 'Search this conversation' }).click();
	await theirs.getByRole('combobox', { name: 'Search this conversation' }).fill('marmalade');
	const results = theirs.getByRole('list', { name: 'Results' }).getByRole('button');
	await expect(results).toHaveCount(1);
	await shot(theirs, 'search');
	await results.click();
	await expect(row(theirs, 'Marmalade')).toBeInViewport();
});

test('a second device gets the history once approved, a planted one gets nothing', async ({
	browser
}) => {
	const { maren, dm, path, mine, theirs } = await encrypted(browser);
	await send(mine, 'before the new laptop');
	await expect(row(theirs, 'before the new laptop')).toBeVisible();

	const laptop = await maren.open(browser, path);
	await expect(laptop.getByText("This device can't open encrypted messages yet.")).toBeVisible();
	await expect(laptop.getByRole('textbox', { name: /^Message / })).toHaveCount(0);
	await shot(laptop, 'new-device');
	await approve(laptop, mine);
	await expect(row(laptop, 'before the new laptop')).toBeVisible();
	await send(laptop, 'from the new laptop');
	await expect(row(theirs, 'from the new laptop')).toBeVisible();
	await expect(row(mine, 'from the new laptop')).toBeVisible();
	await expect(theirs.getByText('security code changed')).toHaveCount(0);

	// Somebody with the database adds a device of their own to Maren's account.
	const stolen = await signUp('Mallory');
	await (await stolen.open(browser)).waitForTimeout(500);
	await expect.poll(async () => (await devicesOf(stolen)).length).toBe(1);
	const [planted] = await devicesOf(stolen);
	const before = await devicesOf(maren);
	await sql(
		`INSERT INTO device_log (SELECT *, '${maren.did}' AS did, 1 AS generation, ${before.length} AS seq, rand::uuid() AS id FROM device_log WHERE did = '${stolen.did}')`
	);
	expect(await devicesOf(maren)).toHaveLength(before.length + 1);
	await Promise.all([mine.reload(), theirs.reload()]);
	await send(theirs, 'only for the real ones');
	await expect(row(mine, 'only for the real ones')).toBeVisible();
	const [keys] = await sql('SELECT device FROM conversation_key');
	expect(keys.map((k: { device: string }) => k.device)).not.toContain(planted.device);

	// Removed in Settings, the laptop can't open what comes next.
	await mine.goto('/settings');
	await mine.getByRole('button', { name: 'Security' }).click();
	const list = mine.getByRole('list', { name: 'Your devices' });
	await expect(list.getByRole('listitem')).toHaveCount(2);
	await shot(mine, 'devices');
	await list.getByRole('button', { name: /^Remove/ }).click();
	await mine.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
	await expect(list.getByRole('listitem')).toHaveCount(1);
	await mine.goto(path);
	await send(theirs, 'the laptop is gone');
	await expect(row(mine, 'the laptop is gone')).toBeVisible();
	await expect(laptop.getByText('the laptop is gone')).toHaveCount(0);
	const { epochs } = await maren.ok('GET', `/channels/${dm}/encryption`);
	expect(epochs).toHaveLength(3);
});

test('what the server changes is not shown as a message', async ({ browser }) => {
	const { dm, mine, theirs } = await encrypted(browser);
	await send(mine, 'meet at noon');
	await send(mine, 'bring the drill');
	await expect(row(theirs, 'bring the drill')).toBeVisible();
	const [noon, drill] = await rowsIn(dm);
	const data = noon.encrypted.data as string;
	const flipped = (data[40] === 'A' ? 'B' : 'A') + data.slice(41);
	await sql(`UPDATE ${noon.id} SET encrypted.data = '${data.slice(0, 40)}${flipped}'`);

	await theirs.reload();
	await expect(theirs.getByText("This message couldn't be verified")).toHaveCount(1);
	await expect(theirs.getByText('meet at noon')).toHaveCount(0);
	await expect(row(theirs, 'bring the drill')).toBeVisible();
	await shot(theirs, 'tampered');

	// One message served in two places.
	await sql(`UPDATE ${noon.id} SET encrypted = ${JSON.stringify(drill.encrypted)}`);
	await theirs.reload();
	await expect(theirs.getByText("This message couldn't be verified")).toHaveCount(1);
	await expect(theirs.getByText('bring the drill')).toHaveCount(1);

	// An old message sent again as if it were new.
	await sql(`DELETE ${noon.id}; UPDATE ${drill.id} SET created_at = time::now() + 90d`);
	await theirs.reload();
	await expect(row(theirs, 'bring the drill')).toContainText(/device says this was written on/);
	await shot(theirs, 'misdated');
	await theirs.setViewportSize({ width: 390, height: 844 });
	await shot(theirs, 'misdated-phone');
	await expect(mine.getByText('says this was written on')).toHaveCount(0);
});

for (const how of ['reconnecting', 'writing']) {
	test(`encryption turned on unheard is noticed when ${how}`, async ({ browser }) => {
		const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
		const dm = await openDm(maren, teo);
		const path = `/channels/@me/${dm}`;
		const [mine, theirs] = await Promise.all([maren.open(browser, path), teo.open(browser)]);
		await expect.poll(async () => (await devicesOf(teo)).length).toBe(1);

		// While `deaf`, nothing the server announces arrives.
		let deaf = false;
		let drop = async () => {};
		await theirs.routeWebSocket(/\/ws/, (ws) => {
			const server = ws.connectToServer();
			server.onMessage((data) => {
				if (!deaf) ws.send(data);
			});
			drop = async () => {
				await ws.close();
				await server.close();
			};
		});
		// Not being able to tell whether it is encrypted passes by itself.
		let failing = true;
		await theirs.route(/\/channels\/[^/]+\/encryption/, (route) =>
			failing ? route.fulfill({ status: 503, json: { message: 'Busy' } }) : route.continue()
		);
		await theirs.goto(path);
		await expect(theirs.getByText("Couldn't check encryption: Busy")).toBeVisible();
		failing = false;
		await expect(theirs.getByRole('textbox', { name: /^Message / })).toBeVisible();

		deaf = true;
		await turnOn(mine);
		await mine.keyboard.press('Escape');
		await expect(theirs.getByRole('button', { name: 'Not encrypted' })).toBeVisible();
		if (how === 'reconnecting') {
			deaf = false;
			await drop();
		} else {
			await send(theirs, 'sent without knowing');
			await expect(row(mine, 'sent without knowing')).toBeVisible();
			expect(JSON.stringify(await rowsIn(dm))).not.toContain('without knowing');
		}
		await expect(theirs.getByRole('button', { name: 'Encrypted', exact: true })).toBeVisible({
			timeout: 20_000
		});
	});
}

test('a device that is not approved asks before it starts over', async ({ browser }) => {
	const { maren, mine, theirs } = await encrypted(browser);
	const sam = await signUp('Sam');
	const other = await openDm(maren, sam);
	await sam.open(browser);
	await expect.poll(async () => (await devicesOf(sam)).length).toBe(1);

	const old = await maren.open(browser, `/channels/@me/${other}`);
	await expect(old.getByRole('button', { name: 'Not encrypted' })).toBeVisible();
	// Starting over leaves no keys behind, but the conversation is still there.
	await sql(`DELETE conversation_key WHERE did = '${maren.did}'`);
	await old.reload();
	await old.getByRole('button', { name: 'Not encrypted' }).click();
	await old.getByRole('button', { name: 'Turn on encryption' }).click();
	await expect(old.getByRole('button', { name: "I can't use another device" })).toBeVisible();
	expect(await devicesOf(maren)).toHaveLength(1);
	await expect(mine.getByText('Approve a new device?')).toBeVisible();
	await expect(theirs.getByText('security code changed')).toHaveCount(0);
});

test('starting over warns the other person', async ({ browser }) => {
	const { maren, dm, path, mine, theirs } = await encrypted(browser);
	await send(mine, 'the old days');
	await expect(row(theirs, 'the old days')).toBeVisible();
	await mine.context().close();

	const fresh = await maren.open(browser, path);
	await fresh.getByRole('button', { name: "I can't use another device" }).click();
	await expect(fresh.getByText("can't be opened again")).toBeVisible();
	await shot(fresh, 'start-over');
	await fresh.getByRole('button', { name: 'Start over' }).click();
	await expect(fresh.getByText("This device wasn't given the key to this message.")).toBeVisible();
	await expect(fresh.getByText('the old days')).toHaveCount(0);

	await expect(theirs.getByText("Maren's security code changed")).toBeVisible();
	await expect(theirs.getByRole('textbox', { name: /^Message / })).toHaveCount(0);
	await send(fresh, 'it is really me');
	await expect(theirs.getByText('Accept their new security code to read this')).toBeVisible();
	await shot(theirs, 'code-changed');
	await theirs.setViewportSize({ width: 390, height: 844 });
	await expect(theirs.getByText('Accept their new security code to read this')).toBeVisible();
	await shot(theirs, 'code-changed-phone');
	await theirs.setViewportSize({ width: 1280, height: 720 });
	await theirs.getByRole('button', { name: 'Accept the new code' }).click();
	await expect(row(theirs, 'it is really me')).toBeVisible();
	await expect(row(theirs, 'the old days')).toBeVisible();
	await send(theirs, 'good to know');
	await expect(row(fresh, 'good to know')).toBeVisible();

	// A server that denies the conversation was ever encrypted isn't believed.
	await sql(`UPDATE ${record(dm)} SET encrypted = false`);
	await theirs.reload();
	await expect(theirs.getByRole('button', { name: 'Encrypted', exact: true })).toBeVisible();
});
