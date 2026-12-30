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
