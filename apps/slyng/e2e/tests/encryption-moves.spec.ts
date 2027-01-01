import { expect, test, type Route } from '@playwright/test';
import {
	composer,
	deviceIn,
	finds,
	keysOf,
	logsOf,
	older,
	reads,
	record,
	talk,
	warning
} from '../lib/older-conversation';
import { openDm, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';
import { row, send } from '../lib/ui';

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
		UPDATE channel SET dm_pair = string::replace(dm_pair, '${teo.did}', '${mallory.did}') WHERE id = ${record(dm)}`);
	const claim = (route: Route) =>
		route.fetch().then(async (response) => {
			const said = await response.json();
			for (const who of said.people) if (who.did === mallory.did) who.former = teo.did;
			await route.fulfill({ response, json: said });
		});
	const conversation = /\/channels\/[^/]+\/encryption/;
	await mine.route(conversation, claim);
	await mine.reload();
	await expect(warning(mine)).toBeVisible();
	await expect(composer(mine)).toHaveCount(0);
	expect(await keysOf(mallory)).toEqual([]);

	// Without the claim, it isn't even the same conversation.
	await mine.unroute(conversation, claim);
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
