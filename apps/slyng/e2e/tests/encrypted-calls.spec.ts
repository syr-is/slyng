import { expect, test, type Page } from '@playwright/test';
import {
	CALL_KEYS,
	eavesdrop,
	framesShown,
	greenness,
	loudest,
	quietShare,
	received
} from '../lib/call';
import { makeServer, signUp, type Person } from '../lib/people';

const join = (page: Page) => page.getByRole('button', { name: 'Join voice' }).click();

/** The code someone sees, once keys have been exchanged with `others` people. */
async function codeSeenBy(page: Page, others: number): Promise<string> {
	const dialog = page.getByRole('dialog');
	if (!(await dialog.isVisible())) {
		await page.getByRole('button', { name: 'Call encryption' }).last().click();
	}
	await expect(dialog.getByRole('listitem')).toHaveCount(others);
	await expect(dialog.getByText('Exchanging keys')).toHaveCount(0);
	return (await dialog.getByTestId('call-code').innerText()).replace(/\s+/g, ' ');
}

const makeRoom = (owner: Person, members: Person[]) =>
	makeServer(owner, members, [{ name: 'Workbench', type: 'voice' }]);

test('everyone in a call sees one code, and it changes with the people', async ({ browser }) => {
	const [maren, teo, priya] = await Promise.all(['Maren', 'Teo', 'Priya'].map((n) => signUp(n)));
	const space = await makeRoom(maren, [teo, priya]);
	const [hers, his, third] = await Promise.all(
		[maren, teo, priya].map((p) => p.open(browser, space.url('Workbench')))
	);
	await join(hers);
	await expect(hers.getByText('Encrypted', { exact: true })).toBeVisible();
	await join(his);

	const two = await codeSeenBy(hers, 1);
	expect(two).toMatch(/^(\d{5} ?){6}$/);
	await expect.poll(() => codeSeenBy(his, 1)).toBe(two);
	await hers.screenshot({ path: test.info().outputPath('code.png') });

	await join(third);
	const three = await codeSeenBy(third, 2);
	expect(three).not.toBe(two);
	await expect.poll(() => codeSeenBy(hers, 2)).toBe(three);
	await expect.poll(() => codeSeenBy(his, 2)).toBe(three);
	// Still talking after the keys changed.
	await hers.waitForTimeout(1500);
	for (const page of [hers, his, third]) {
		await expect.poll(() => loudest(page)).toBeGreaterThan(0.05);
		expect(await quietShare(page)).toBeGreaterThan(0.3);
	}

	await third.keyboard.press('Escape');
	await third.getByTitle('Disconnect').click();
	await expect.poll(() => codeSeenBy(hers, 1)).toBe(two);
	await hers.waitForTimeout(1500);
	expect(await quietShare(his)).toBeGreaterThan(0.3);
	await expect.poll(() => loudest(his)).toBeGreaterThan(0.05);
});

test('whoever runs the server can take part but not listen', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeRoom(maren, [teo]);
	const hers = await maren.open(browser, space.url('Workbench'));
	const his = await teo.open(browser, space.url('Workbench'));
	await join(hers);
	await join(his);
	await hers.getByTitle('Turn on camera').click();

	// A moment after a server changed, whoever doesn't belong in its calls is removed.
	await hers.waitForTimeout(2000);
	const operator = await eavesdrop(browser, space.channels.Workbench, 'did:web:operator.example');
	await expect
		.poll(async () => (await received(operator)).framesReceived, { timeout: 20_000 })
		.toBeGreaterThan(60);
	const { encryption, framesDecoded, framesReceived } = await received(operator);
	expect(encryption).toEqual([1, 1, 1]);
	// Now and then a decoder makes grey noise out of an encrypted frame.
	expect(framesDecoded).toBeLessThan(framesReceived / 10);
	const [seen, meant] = [await greenness(operator), await greenness(his)];
	expect(meant).toBeGreaterThan(30);
	expect(seen).toBeLessThan(meant / 5);
	expect(await quietShare(operator)).toBeLessThan(0.1);

	// The person they were meant for sees and hears all of it.
	expect(await framesShown(his)).toBeGreaterThan(5);
	expect(await quietShare(his)).toBeGreaterThan(0.3);

	// And the extra listener doesn't go unnoticed.
	await his.getByRole('button', { name: 'Call encryption' }).last().click();
	const stranger = his.getByRole('listitem').filter({ hasText: "No key, can't hear you" });
	await expect(stranger).toHaveCount(1);
	await his.screenshot({ path: test.info().outputPath('operator.png') });
});

test('a call needs a key', async () => {
	const maren = await signUp('Maren');
	const space = await makeRoom(maren, []);
	const channel_id = space.channels.Workbench;
	expect((await maren.call('POST', '/voice/token', { channel_id })).status).toBe(400);
	const weak = { channel_id, public_key: 'none', pq_key_hash: CALL_KEYS.pq_key_hash };
	expect((await maren.call('POST', '/voice/token', weak)).status).toBe(400);
	// What an app from before 1.4 sends, and one that gets it wrong.
	const { public_key } = CALL_KEYS;
	for (const more of [{}, { pq_key_hash: '' }, { pq_key_hash: 'short' }]) {
		const old = await maren.call('POST', '/voice/token', { channel_id, public_key, ...more });
		expect(old.status).toBe(400);
		expect(old.body.message).toContain('Update Slyng to join calls');
	}
	const { token } = await maren.ok('POST', '/voice/token', { channel_id, ...CALL_KEYS });
	const { metadata } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
	expect(JSON.parse(metadata)).toEqual({ did: maren.did, ...CALL_KEYS });
});
