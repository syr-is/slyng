import { expect, test, type Page } from '@playwright/test';

const SIZES = { desktop: { width: 1280, height: 860 }, phone: { width: 390, height: 844 } };

/** Light and dark, at the size the page has. Nothing may stick out at the side. */
export async function looks(page: Page, name: string): Promise<void> {
	const width = page.viewportSize()?.width ?? SIZES.desktop.width;
	const size = width < 768 ? 'phone' : 'desktop';
	for (const colorScheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme });
		await page.waitForTimeout(350);
		const wide = await page.evaluate(() => document.documentElement.scrollWidth);
		expect(wide, `${name} on a ${size}`).toBeLessThanOrEqual(width);
		await page.screenshot({ path: test.info().outputPath(`${name}-${size}-${colorScheme}.png`) });
	}
	await page.emulateMedia({ colorScheme: null });
}

/** The same on a desktop and a phone. Dialogs close when the size changes that much. */
export async function shots(page: Page, name: string): Promise<void> {
	for (const viewport of Object.values(SIZES)) {
		await page.setViewportSize(viewport);
		await looks(page, name);
	}
	await page.setViewportSize(SIZES.desktop);
}
