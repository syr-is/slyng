import { expect, test, type Page } from '@playwright/test';
import { makeServer, signUp } from '../lib/people';

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

async function swipe(page: Page, from: number, to: number) {
	const touch = await page.context().newCDPSession(page);
	const at = (x: number) => [{ x, y: 400 }];
	await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(from) });
	for (let i = 1; i <= 5; i++) {
		const x = from + ((to - from) * i) / 5;
		await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(x) });
	}
	await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** Swipe the sections in, open each one, and see that it gets the whole screen. */
async function openEverySection(page: Page) {
	const nav = page.getByRole('navigation', { name: /settings/i });
	const menu = page.getByRole('button', { name: 'All settings' });
	await expect(menu).toBeInViewport({ ratio: 1 });
	await expect(nav).not.toBeInViewport();
	await swipe(page, 60, 300);
	await expect(nav).toBeInViewport({ ratio: 1 });
	await swipe(page, 350, 100);
	await expect(nav).not.toBeInViewport();

	const sections = await nav.getByRole('button', { includeHidden: true }).allTextContents();
	expect(sections.length).toBeGreaterThan(5);
	for (const section of sections) {
		// Chrome can swallow a tap that comes right after a swipe.
		await expect(async () => {
			await menu.tap({ timeout: 1000 });
			await expect(nav).toBeInViewport({ timeout: 1000 });
		}).toPass();
		await nav.getByRole('button', { name: section.trim(), exact: true }).tap();
		await expect(nav).not.toBeInViewport();
		// The page is neither pushed aside nor wider than the phone.
		await expect(menu).toBeInViewport({ ratio: 1 });
		const title = page.getByRole('main').getByRole('heading').first();
		await expect
			.poll(async () => (await title.boundingBox())?.x ?? -1, { message: section })
			.toBeGreaterThanOrEqual(0);
		if (process.env.SHOTS) {
			await page.waitForTimeout(500);
			await page.screenshot({
				path: `${process.env.SHOTS}/${section.trim()}-${sections.length}.png`
			});
		}
	}
}

test('settings on a phone: swipe for the sections, and each fills the screen', async ({
	browser
}) => {
	// More than twenty pages, one after the other.
	test.slow();
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const page = await maren.open(browser, '/settings', phone);
	await openEverySection(page);
	await page.goto(space.url('lounge').replace(/[^/]+$/, 'settings'));
	await openEverySection(page);
});
