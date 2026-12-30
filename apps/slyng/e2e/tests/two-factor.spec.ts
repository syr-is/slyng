import { expect, test, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { request, signUp } from '../lib/people';
import { makeExport } from '../lib/transfers';

/** What an authenticator app would show. `steps` looks 30 seconds ahead or back. */
function appCode(secret: string, steps = 0): string {
	const bits = [...secret]
		.map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
		.join('');
	const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + steps));
	const mac = createHmac('sha1', key).update(counter).digest();
	const value = mac.readUInt32BE(mac[19] & 0xf) & 0x7fffffff;
	return String(value % 1_000_000).padStart(6, '0');
}

async function saveCodes(page: Page): Promise<string[]> {
	await page.getByTestId('codes').waitFor();
	const codes = await page.getByTestId('codes').getByRole('listitem').allInnerTexts();
	await page.getByRole('checkbox', { name: /^I've saved/ }).check();
	await page.getByRole('button', { name: 'Continue' }).click();
	return codes;
}

async function openSecurity(page: Page) {
	await page.goto('/settings');
	await page.getByRole('button', { name: 'Security' }).click();
}

async function givePassword(page: Page, password: string, button = 'Continue') {
	await page.getByRole('dialog').getByLabel('Password').fill(password);
	await page.getByRole('dialog').getByRole('button', { name: button }).click();
}

async function typeLogin(page: Page, username: string, password: string) {
	await page.goto('/login');
	await page.getByRole('button', { name: 'Local account' }).click();
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in', exact: true }).last().click();
}

test('an authenticator app is asked for at sign-in, and backup codes stand in for it', async ({
	browser
}) => {
	const maren = await signUp('Maren');
	const page = await maren.open(browser, '/settings');
	await openSecurity(page);
	await page.getByRole('button', { name: 'Add authenticator app' }).click();
	await givePassword(page, maren.password);
	const secret = await page.getByTestId('totp-secret').innerText();

	// Not in force until a code proves it works.
	const login = (second_factor?: object) =>
		request('POST', '/auth/local/login', {
			username: maren.username,
			password: maren.password,
			second_factor
		});
	expect((await login()).status).toBe(201);
	await page.getByLabel('6-digit code').fill(appCode(secret, -1));
	await page.getByRole('button', { name: 'Turn on' }).click();
	const codes = await saveCodes(page);
	expect(codes).toHaveLength(10);
	await expect(page.getByText('10 backup codes left')).toBeVisible();

	const refused = await login();
	expect(refused.status).toBe(401);
	expect(refused.body).toMatchObject({ code: 'second_factor_required' });
	expect(JSON.stringify(refused.body)).not.toContain('bridge');

	const phone = await (await browser.newContext()).newPage();
	await typeLogin(phone, maren.username, maren.password);
	const dialog = phone.getByRole('dialog', { name: 'Two-factor check' });
	await dialog.getByLabel('6-digit code').fill('000000');
	await dialog.getByRole('button', { name: 'Confirm' }).click();
	await expect(dialog.getByText("That didn't work")).toBeVisible();
	const code = appCode(secret);
	await dialog.getByLabel('6-digit code').fill(code);
	await dialog.getByRole('button', { name: 'Confirm' }).click();
	await expect(phone).toHaveURL(/\/channels\/@me/);

	// Seen over a shoulder, the same code is no use a second time.
	expect((await login({ method: 'totp', code })).status).toBe(401);

	const other = await (await browser.newContext()).newPage();
	await typeLogin(other, maren.username, maren.password);
	await other.getByRole('button', { name: 'Use a backup code' }).click();
	await other.getByLabel('Backup code').fill(codes[0].toLowerCase());
	await other.getByRole('button', { name: 'Confirm' }).click();
	await expect(other).toHaveURL(/\/channels\/@me/);
	expect((await login({ method: 'backup', code: codes[0] })).status).toBe(401);
	expect((await login({ method: 'backup', code: codes[1] })).status).toBe(201);
});

test('everything that opens the identity key asks too', async () => {
	const maren = await signUp('Maren');
	const { password } = maren;
	const { recovery_code } = await maren.ok('POST', '/account/recovery-code', { password });
	const setup = await maren.ok('POST', '/account/second-factor/totp', { password });
	const { backup_codes } = await maren.ok('POST', '/account/second-factor/totp/confirm', {
		code: appCode(setup.secret)
	});
	await makeExport(maren);
	const next = 'Bb2-another-password';
	const requests: [string, object][] = [
		['/identity/export/download', { password }],
		['/identity/rotate', { mode: 'aegis', password }],
		['/account/password', { current_password: password, new_password: next }],
		['/account/recovery-code', { password }],
		['/account/second-factor/passkey/options', { password }],
		['/account/second-factor/backup-codes', { password }],
		['/auth/local/recover', { username: maren.username, recovery_code, new_password: next }]
	];
	for (const [path, body] of requests) {
		const res = await maren.call('POST', path, body);
		expect([path, res.status, res.body.code]).toEqual([path, 401, 'second_factor_required']);
	}
	const { factors } = await maren.ok('GET', '/account/security');
	const remove = `/account/second-factor/${encodeURIComponent(factors[0].id)}/remove`;
	expect((await maren.call('POST', remove, { password })).status).toBe(401);

	const proof = { second_factor: { method: 'backup', code: backup_codes[0] } };
	const download = await maren.call('POST', '/identity/export/download', { password, ...proof });
	expect(download.status).toBe(201);

	// Guessing stops working, even with the right code in the end.
	const guess = (code: string) =>
		maren.call('POST', '/account/recovery-code', {
			password,
			second_factor: { method: 'backup', code }
		});
	const together = await Promise.all([1, 2, 3, 4].map((n) => guess(`wrong-${n}`)));
	for (const { status } of together) expect([401, 429]).toContain(status);
	for (let n = 0; n < 8; n++) await guess(`wrong-again-${n}`);
	expect((await guess(backup_codes[1])).status).toBe(429);

	// Nobody else can touch it, or is held up by it.
	const teo = await signUp('Teo');
	expect((await teo.call('POST', remove, { password: teo.password })).status).toBe(404);
});

test('a passkey works as the second factor', async ({ browser }) => {
	const maren = await signUp('Maren');
	const page = await maren.open(browser, '/settings');
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('WebAuthn.enable');
	await cdp.send('WebAuthn.addVirtualAuthenticator', {
		options: {
			protocol: 'ctap2',
			transport: 'internal',
			hasResidentKey: true,
			hasUserVerification: true,
			isUserVerified: true
		}
	});
	await openSecurity(page);
	await page.getByRole('button', { name: 'Add passkey' }).click();
	await givePassword(page, maren.password);
	expect(await saveCodes(page)).toHaveLength(10);
	await expect(page.getByText(/^Passkey added/).first()).toBeVisible();

	await page.context().clearCookies();
	await page.evaluate(() => localStorage.clear());
	await typeLogin(page, maren.username, maren.password);
	await page.getByRole('button', { name: 'Continue with your passkey' }).click();
	await expect(page).toHaveURL(/\/channels\/@me/);

	// Removing the last factor takes the backup codes with it.
	await openSecurity(page);
	await page.getByRole('button', { name: /^Remove Passkey/ }).click();
	await givePassword(page, maren.password, 'Remove');
	await expect(page.getByRole('dialog', { name: 'Two-factor check' })).toBeVisible();
	await page.screenshot({ path: test.info().outputPath('ask.png') });
	await page.getByRole('button', { name: 'Continue with your passkey' }).click();
	await expect(page.getByText('backup codes left')).toHaveCount(0);
	const { username, password } = maren;
	expect((await request('POST', '/auth/local/login', { username, password })).status).toBe(201);
	expect(await maren.call('GET', '/account/security')).toMatchObject({
		body: { factors: [], backup_codes_left: 0 }
	});
});
