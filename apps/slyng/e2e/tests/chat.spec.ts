import { expect, test } from '@playwright/test';
import { makeServer, signUp } from '../lib/people';
import { send } from '../lib/ui';

test('a new account can be created from the login page', async ({ page }) => {
	await page.goto('/login');
	await page.getByRole('button', { name: 'New account' }).click();
	const name = `maren_${Date.now().toString(36)}`;
	await page.getByLabel('Username').fill(name);
	await page.getByLabel('Display name').fill('Maren');
	await page.getByRole('button', { name: 'Continue' }).click();

	await page.getByLabel('Password', { exact: true }).fill('A-long-test-passw0rd');
	await page.getByLabel('Confirm password').fill('A-different-passw0rd');
	await page.getByRole('button', { name: 'Continue' }).click();
	await expect(page.getByText("Passwords don't match")).toBeVisible();

	await page.getByLabel('Confirm password').fill('A-long-test-passw0rd');
	await page.getByRole('button', { name: 'Continue' }).click();
	await page.getByLabel("I've saved it somewhere safe").check();
	await page.getByRole('button', { name: 'Continue' }).click();
	await page.waitForURL('**/channels/@me');
});

test('messages arrive live and survive a reload', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const [a, b] = await Promise.all([
		maren.open(browser, space.url('lounge')),
		teo.open(browser, space.url('lounge'))
	]);

	await expect(b.getByText('Welcome to #lounge')).toBeVisible();
	await send(a, 'Doors open at 6');
	await expect(b.getByText('Doors open at 6')).toBeVisible();

	await b.reload();
	await expect(b.getByText('Doors open at 6')).toBeVisible();
});
