import { expect, test, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { makeServer, request, signUp } from '../lib/people';
import { makeExport } from '../lib/transfers';

const newPassword = () => `Aa1${randomBytes(12).toString('base64url')}`;
const signIn = (username: string, password: string) =>
	request('POST', '/auth/local/login', { username, password });

async function readCode(page: Page): Promise<string> {
	const code = (await page.getByTestId('codes').innerText()).trim();
	expect(code).toMatch(/^(\w{4}-){6}\w{4}$/);
	const go = page.getByRole('button', { name: 'Continue' });
	await expect(go).toBeDisabled();
	await page.getByLabel("I've saved it somewhere safe").check();
	await go.click();
	return code;
}

test('signing up hands out a code that gets a forgotten password back', async ({ browser }) => {
	const context = await browser.newContext();
	const page = await context.newPage();
	const username = `maren_${randomBytes(4).toString('hex')}`;
	const first = newPassword();
	const second = newPassword();

	await page.goto('/login');
	await page.getByRole('button', { name: 'Local account' }).click();
	await page.getByRole('button', { name: 'New account' }).click();
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Display name').fill('Maren');
	await page.getByRole('button', { name: 'Continue' }).click();
	await page.getByLabel('Password', { exact: true }).fill(first);
	await page.getByLabel('Confirm password').fill(first);
	await page.getByRole('button', { name: 'Continue' }).click();
	const code = await readCode(page);
	await expect(page).toHaveURL(/\/channels\/@me/);

	const other = await browser.newContext();
	const lost = await other.newPage();
	await lost.goto('/login');
	await lost.getByRole('button', { name: 'Local account' }).click();
	await lost.getByRole('button', { name: 'Forgot your password?' }).click();
	const recover = async (typed: string) => {
		await lost.getByLabel('Username').fill(username);
		await lost.getByLabel('Recovery code').fill(typed);
		await lost.getByLabel('New password', { exact: true }).fill(second);
		await lost.getByLabel('Confirm new password').fill(second);
		await lost.getByRole('button', { name: 'Set password and sign in' }).click();
	};
	await recover('0000-0000-0000-0000-0000-0000-0000');
	await expect(lost.getByRole('alert')).toContainText("don't match");
	// As someone might copy it from paper.
	await recover(code.toLowerCase().replace(/-/g, ' '));
	const replacement = await readCode(lost);
	expect(replacement).not.toBe(code);
	await expect(lost).toHaveURL(/\/channels\/@me/);

	// The first browser is signed out and told why.
	await expect(page).toHaveURL(/\/login/);
	await expect(page.getByText('Your password was reset. Sign in again.')).toBeVisible();

	expect((await signIn(username, first)).status).toBe(401);
	expect((await signIn(username, second)).status).toBe(201);
	const again = await request('POST', '/auth/local/recover', {
		username,
		recovery_code: code,
		new_password: first
	});
	expect(again.status).toBe(401);
});

test('changing a password keeps the key and ends other sign-ins', async ({ browser }) => {
	const maren = await signUp('Maren');
	await makeServer(maren);
	const { body } = await signIn(maren.username, maren.password);
	const elsewhere = (await request('POST', '/auth/exchange', { code: body.bridge })).body.session;
	const next = newPassword();

	const page = await maren.open(browser, '/settings');
	await page.getByRole('button', { name: 'Security' }).click();
	const change = async (current: string) => {
		await page.getByLabel('Current password').fill(current);
		await page.getByLabel('New password', { exact: true }).fill(next);
		await page.getByLabel('Confirm new password').fill(next);
		await page.getByRole('button', { name: 'Change password' }).click();
	};
	await change(next);
	await expect(page.getByText('That password is wrong')).toBeVisible();
	await change(maren.password);
	await expect(page.getByText('Password changed.')).toBeVisible();

	expect((await maren.call('GET', '/auth/me')).status).toBe(200);
	expect((await request('GET', '/auth/me', undefined, elsewhere)).status).toBe(401);
	expect((await signIn(maren.username, maren.password)).status).toBe(401);
	expect((await signIn(maren.username, next)).status).toBe(201);
	// Downloading an export signs it with the identity key, so it proves the key still opens.
	await makeExport(maren);
	const download = (password: string) =>
		maren.call('POST', '/identity/export/download', { password });
	expect((await download(maren.password)).status).toBe(403);
	expect((await download(next)).status).toBe(201);

	await page.getByRole('button', { name: 'Make a new code' }).click();
	await page.getByRole('dialog').getByLabel('Password').fill(next);
	await page.getByRole('button', { name: 'Make code' }).click();
	const code = await readCode(page);
	const back = await request('POST', '/auth/local/recover', {
		username: maren.username,
		recovery_code: code,
		new_password: maren.password
	});
	expect(back.status).toBe(201);
	expect(back.body.did).toBe(maren.did);
});

test('a new identity key comes with a new recovery code', async () => {
	const maren = await signUp('Maren');
	const recover = (recovery_code: string, new_password: string) =>
		request('POST', '/auth/local/recover', {
			username: maren.username,
			recovery_code,
			new_password
		});
	const old = await maren.ok('POST', '/account/recovery-code', { password: maren.password });
	const rotated = await maren.ok('POST', '/identity/rotate', {
		mode: 'aegis',
		password: maren.password
	});
	const next = newPassword();
	expect((await recover(old.recovery_code, next)).status).toBe(401);
	expect((await recover(rotated.data.recovery_code, next)).status).toBe(201);

	// Changes at the same moment: one wins, and the account still opens.
	const { body } = await signIn(maren.username, next);
	maren.token = (await request('POST', '/auth/exchange', { code: body.bridge })).body.session;
	const options = [newPassword(), newPassword()];
	const results = await Promise.all(
		options.map((new_password) =>
			maren.call('POST', '/account/password', { current_password: next, new_password })
		)
	);
	const won = results.findIndex((r) => r.status === 201);
	expect(results.filter((r) => r.status === 201)).toHaveLength(1);
	const winner = await signIn(maren.username, options[won]);
	expect(winner.status).toBe(201);
	maren.token = (
		await request('POST', '/auth/exchange', { code: winner.body.bridge })
	).body.session;
	await maren.ok('POST', '/account/recovery-code', { password: options[won] });
});
