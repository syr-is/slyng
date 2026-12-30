import { expect, test, type Page } from '@playwright/test';
import { makeServer, signUp } from '../lib/people';

/** How loud the call is for a listener: the fake microphone beeps every second. */
async function loudest(page: Page, ms = 1500): Promise<number> {
	return page.evaluate(async (ms) => {
		const audio = [...document.querySelectorAll('audio')].find((el) => el.srcObject);
		if (!audio) return -1;
		const context = new AudioContext();
		await context.resume();
		const analyser = context.createAnalyser();
		context.createMediaStreamSource(audio.srcObject as MediaStream).connect(analyser);
		const samples = new Float32Array(analyser.fftSize);
		let peak = 0;
		for (const end = performance.now() + ms; performance.now() < end; ) {
			analyser.getFloatTimeDomainData(samples);
			for (const s of samples) peak = Math.max(peak, Math.abs(s));
			await new Promise((r) => setTimeout(r, 20));
		}
		await context.close();
		return peak;
	}, ms);
}

async function usePushToTalk(page: Page) {
	await page.goto('/settings');
	await page.getByRole('button', { name: 'Audio', exact: true }).click();
	await page.getByRole('checkbox', { name: /Push to talk/ }).check();
}

test('nothing is heard until the chosen key is held', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(
		maren,
		[teo],
		[{ name: 'lounge' }, { name: 'Workbench', type: 'voice' }]
	);
	const talker = await maren.open(browser, space.url('lounge'));
	await usePushToTalk(talker);
	await talker.getByRole('button', { name: /^Push to talk key/ }).click();
	await talker.keyboard.press('F8');
	await expect(talker.getByRole('button', { name: 'Push to talk key: F8' })).toBeVisible();

	const listener = await teo.open(browser, space.url('Workbench'));
	await talker.goto(space.url('Workbench'));
	await talker.getByRole('button', { name: 'Join voice' }).click();
	await listener.getByRole('button', { name: 'Join voice' }).click();
	await expect(talker.getByText('Hold F8 to talk')).toBeVisible();
	await expect.poll(() => loudest(listener, 200)).toBeGreaterThanOrEqual(0);
	expect(await loudest(listener)).toBeLessThan(0.01);

	await talker.keyboard.down('F8');
	await expect(talker.getByRole('status')).toHaveText('Transmitting');
	await expect.poll(() => loudest(listener)).toBeGreaterThan(0.05);
	await talker.keyboard.up('F8');
	await expect(talker.getByText('Hold F8 to talk')).toBeVisible();
	await listener.waitForTimeout(500);
	expect(await loudest(listener)).toBeLessThan(0.01);

	// Mute wins over the key.
	await talker.getByTitle('Mute', { exact: true }).click();
	await talker.keyboard.down('F8');
	expect(await loudest(listener)).toBeLessThan(0.01);
	await talker.keyboard.up('F8');
	await talker.getByTitle('Unmute').click();

	// Holding a key when the window loses focus must not leave the mic open.
	await talker.keyboard.down('F8');
	await expect(talker.getByRole('status')).toHaveText('Transmitting');
	await talker.evaluate(() => window.dispatchEvent(new Event('blur')));
	await expect(talker.getByText('Hold F8 to talk')).toBeVisible();
});

test('a phone gets a button to hold', async ({ browser }) => {
	const maren = await signUp('Maren');
	const space = await makeServer(maren, [], [{ name: 'Workbench', type: 'voice' }]);
	const page = await maren.open(browser, space.url('Workbench'));
	await usePushToTalk(page);
	await page.setViewportSize({ width: 390, height: 800 });
	await page.goto(space.url('Workbench'));
	await page.getByRole('button', { name: 'Join voice' }).click();
	// The closed channel drawer has its own copy, off screen.
	const button = page.getByRole('button', { name: 'Hold to talk' }).last();
	await expect(button).toBeInViewport();
	const box = (await button.boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	await expect(page.getByRole('button', { name: 'Transmitting' }).last()).toBeInViewport();
	await page.screenshot({ path: test.info().outputPath('phone.png') });
	await page.mouse.up();
	await expect(button).toBeInViewport();
});
