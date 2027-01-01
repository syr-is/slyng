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

test('a pasted link to this site opens in the app, and others ask first', async ({ browser }) => {
	const maren = await signUp('Maren');
	const space = await makeServer(maren, []);
	const page = await maren.open(browser, space.url('lounge'));
	const box = page.getByRole('textbox', { name: /^Message / });
	const paste = async (text: string) => {
		await box.click();
		await box.evaluate((el, text) => {
			const clipboardData = new DataTransfer();
			clipboardData.setData('text/plain', text);
			el.dispatchEvent(
				new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
			);
		}, text);
		await page.keyboard.press('Enter');
	};
	const messages = page.locator('[data-message-id]');

	await paste('https://a.example/b');
	const other = messages.getByRole('link', { name: 'https://a.example/b', exact: true });
	await expect(other).toHaveAttribute('href', 'https://a.example/b');
	await expect(messages.filter({ hasText: '](' })).toHaveCount(0);
	await other.click();
	const warning = page.getByRole('dialog', { name: 'Leaving slyng' });
	await expect(warning.getByText('https://a.example/b')).toBeVisible();
	await warning.getByRole('button', { name: 'Cancel' }).click();

	const friends = new URL('/channels/@me/friends', page.url()).href;
	await paste(friends);
	await messages.getByRole('link', { name: friends, exact: true }).click();
	await page.waitForURL(friends);
	await expect(warning).toHaveCount(0);
	expect(page.context().pages()).toHaveLength(1);
});

test('opening a profile from the card still asks after the card has closed', async ({
	browser
}) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const page = await maren.open(browser);
	// As if Teo's profile were on another site.
	await page.route(/well-known(\/|%2F)syr(\/|%2F)did/, async (route) => {
		const response = await route.fetch();
		const manifest = await response.json();
		await route.fulfill({ response, json: { ...manifest, web_profile: 'https://a.example/teo' } });
	});
	await page.goto(space.url('lounge'));
	const his = await teo.open(browser, space.url('lounge'));
	await send(his, 'Hello from elsewhere');

	const row = page.locator('[data-message-id]').filter({ hasText: 'Hello from elsewhere' });
	await row.getByText('Teo', { exact: true }).hover();
	// By its text: the question hides everything else from screen readers.
	const link = page.getByText('Open profile');
	await link.click();
	const question = page.getByRole('dialog', { name: 'Leaving slyng' });
	await expect(question).toBeVisible();
	await page.mouse.move(2, 2);
	await expect(link).toHaveCount(0);
	await expect(question.getByText('https://a.example/teo')).toBeVisible();

	const opened = page.context().waitForEvent('page');
	await question.getByRole('button', { name: 'Continue' }).click();
	expect((await opened).url()).toMatch(/a\.example|about:blank|chrome-error/);
	await expect(question).toHaveCount(0);
});
