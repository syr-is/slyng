import type { Locator, Page } from '@playwright/test';

/** Type into the open channel's composer and send. */
export async function send(page: Page, text: string): Promise<void> {
	const box = page.getByRole('textbox', { name: /^Message / });
	await box.click();
	await page.keyboard.type(text);
	await page.keyboard.press('Enter');
}

/** The row for a message, found by its text. */
export function row(page: Page, text: string): Locator {
	return page.locator('[data-message-id]').filter({ hasText: text }).last();
}

export async function saveCodes(page: Page): Promise<string[]> {
	await page.getByTestId('codes').waitFor();
	const codes = await page.getByTestId('codes').getByRole('listitem').allInnerTexts();
	await page.getByRole('checkbox', { name: /^I've saved/ }).check();
	await page.getByRole('button', { name: 'Continue' }).click();
	return codes;
}

export async function openSecurity(page: Page) {
	await page.goto('/settings');
	await page.getByRole('button', { name: 'Security' }).click();
}

export async function givePassword(page: Page, password: string, button = 'Continue') {
	await page.getByRole('dialog').getByLabel('Password').fill(password);
	await page.getByRole('dialog').getByRole('button', { name: button }).click();
}

/** The question before something that matters, whatever led to it. */
export async function confirmPassword(page: Page, password: string) {
	const ask = page.getByRole('dialog', { name: 'Is it you?' });
	await ask.getByLabel('Your password').fill(password);
	await ask.getByRole('button', { name: 'Confirm' }).click();
}

export async function typeLogin(page: Page, username: string, password: string) {
	await page.goto('/login');
	await page.getByRole('button', { name: 'Local account' }).click();
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in', exact: true }).last().click();
}

/** A device that says yes to every passkey question. */
export async function fakePasskeys(page: Page) {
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
}
