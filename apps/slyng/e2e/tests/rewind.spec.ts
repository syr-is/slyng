import { expect, test, type Page } from '@playwright/test';
import { startCallBot, tones } from '../lib/call-bot';
import { CUE_SECONDS, makeFilm } from '../lib/film';
import { makeServer, signUp, type Person } from '../lib/people';
import { tapSound, watchClock } from '../lib/rewind';

const H264 = { codec: 'h264', height: 720, bitrate: 2_500_000 };
const VP8 = { codec: 'vp8', height: 360, bitrate: 800_000 };
/** Sound and picture apart by less than people notice, in milliseconds. */
const TOGETHER = 120;
/** A computer that can't keep up doesn't have them together in the live stream either. */
const apart = (live: { delay: number }) => Math.max(TOGETHER, Math.abs(live.delay) || 0);

const join = (page: Page) => page.getByRole('button', { name: 'Join voice' }).click();
const bar = (page: Page) => page.getByRole('group', { name: 'Rewind' });
const back = (page: Page) =>
	bar(page).getByRole('button', { name: 'Back 10 seconds' }).click({ force: true });
/** How many seconds there are to go back. */
const available = async (page: Page) =>
	(await bar(page).count())
		? -Number(await bar(page).getByRole('slider', { name: 'How far back' }).getAttribute('min'))
		: 0;
/** Small ones only have the buttons. */
const expand = (page: Page) => page.getByTitle('Expand').first().click({ force: true });
const choose = async (page: Page, menu: string, choice: string | { label: string }) => {
	await page.getByRole('button', { name: 'Picture and sound' }).click({ force: true });
	await page.getByRole('combobox', { name: menu }).selectOption(choice);
	await page.keyboard.press('Escape');
};
const audible = (page: Page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('audio')].filter((el) => el.srcObject).map((el) => !el.muted)
	);

/**
 * For how much of some seconds the subtitles fit the picture. The square in it
 * is white while their number is odd.
 */
const agreement = (page: Page) =>
	page.evaluate(async () => {
		const shown =
			document.querySelector<HTMLCanvasElement>('[data-testid=rewound]') ??
			[...document.querySelectorAll('video')].sort((a, b) => b.videoWidth - a.videoWidth)[0];
		const small = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
		const context = small.getContext('2d', { willReadFrequently: true })!;
		let [same, all] = [0, 0];
		for (const end = performance.now() + 7000; performance.now() < end; all++) {
			context.drawImage(shown, 0, 0, 64, 36);
			const isWhite = context.getImageData(32, 18, 1, 1).data[0] > 128;
			const text = document.querySelector('[data-testid=subtitles]')?.textContent ?? '';
			if (isWhite === (Number(/\d+/.exec(text)?.[0]) % 2 === 1)) same++;
			await new Promise((done) => setTimeout(done, 20));
		}
		return same / all;
	});

async function setUp(names: string[]) {
	const people = await Promise.all(names.map((n) => signUp(n)));
	const [owner, ...members] = people as [Person, ...Person[]];
	const space = await makeServer(owner, members, [{ name: 'Lake', type: 'voice' }]);
	const username = `lake_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const { bot, token } = await owner.ok('POST', '/bots', { username, display_name: 'Lake camera' });
	await owner.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	return { people, space, token: token as string };
}

test('a viewer goes back in a live stream, and nobody else notices', async ({ browser }) => {
	test.setTimeout(240_000);
	const { people, space, token } = await setUp(['Maren', 'Teo']);
	const [hers, his] = await Promise.all(people.map((p) => p.open(browser, space.url('Lake'))));
	await tapSound(hers);
	await hers.reload();
	await join(hers);
	await join(his);
	const bot = startCallBot(token, space.channels.Lake, {
		CLOCK: '1',
		LIVE: '1',
		VERSIONS: JSON.stringify([H264, VP8])
	});
	try {
		await test.step('the control comes once there is something to go back to', async () => {
			await expect
				.poll(async () => (await watchClock(hers, false, 300)).width, { timeout: 25_000 })
				.toBe(640);
			await expect(bar(hers)).toHaveCount(1);
			await bar(hers).hover({ force: true });
			await hers.screenshot({ path: test.info().outputPath('tile.png') });
			await choose(hers, 'Quality', '360p, 30 fps');
			await expand(hers);
			await expect.poll(() => available(hers), { timeout: 40_000 }).toBeGreaterThan(8);
		});

		await test.step('20 seconds back, with the sound that belongs to it', async () => {
			// Another size and format in between.
			await choose(hers, 'Quality', '720p, 30 fps');
			await expect.poll(async () => (await watchClock(hers, false, 300)).width).toBe(1280);
			await expect.poll(() => available(hers), { timeout: 40_000 }).toBeGreaterThan(24);
			const live = await watchClock(hers, false);
			await back(hers);
			await back(hers);
			await expect(bar(hers).getByTestId('behind')).toHaveText(/^-0:(19|20|21)$/);
			await hers.waitForTimeout(1000);
			const then = await watchClock(hers, true);
			test.info().annotations.push({
				type: 'live and 20 seconds back',
				description: JSON.stringify([live, then])
			});
			expect(then.live! - then.picture!).toBeGreaterThanOrEqual(19);
			expect(then.live! - then.picture!).toBeLessThanOrEqual(21);
			expect(Math.abs(then.delay)).toBeLessThanOrEqual(apart(live));
			// A slow computer doesn't show every picture of the live one either.
			expect(then.rate).toBeGreaterThan(Math.min(20, live.rate * 0.5));
			// The bot's sound is from then, and Teo's voice from now.
			expect((await audible(hers)).sort()).toEqual([false, true]);
			await hers.screenshot({ path: test.info().outputPath('expanded.png') });
		});

		await test.step('someone else stays live, and the bot goes on', async () => {
			// Pictures can come late for a moment, but never 20 seconds.
			await expect(async () => {
				const [mine, other] = await Promise.all([
					watchClock(hers, true, 1000),
					watchClock(his, false, 1000)
				]);
				expect(Math.abs(other.picture! - mine.live!)).toBeLessThanOrEqual(1);
			}).toPass({ timeout: 15_000 });
			await expect(his.getByTestId('rewound')).toHaveCount(0);
			expect(await audible(his)).toContain(true);
			expect(bot.last?.state).toBe('playing');
		});

		await test.step('across the change of size and format', async () => {
			const slider = bar(hers).getByRole('slider', { name: 'How far back' });
			await slider.fill((await slider.getAttribute('min'))!);
			await expect.poll(async () => (await watchClock(hers, true, 300)).width).toBe(640);
			const before = await watchClock(hers, true, 300);
			await expect
				.poll(async () => (await watchClock(hers, true, 300)).width, { timeout: 40_000 })
				.toBe(1280);
			const after = await watchClock(hers, true);
			expect(after.picture).toBeGreaterThan(before.picture!);
			expect(Math.abs(after.delay)).toBeLessThan(TOGETHER);
		});

		await test.step('bigger, in the dark and on a phone', async () => {
			await hers.getByTitle('Fullscreen').click({ force: true });
			await hers.waitForTimeout(500);
			await hers.screenshot({ path: test.info().outputPath('fullscreen.png') });
			await hers.getByTitle('Leave fullscreen').click();
			await expect(hers.getByTestId('rewound')).toHaveCount(1);
			await hers.screenshot({ path: test.info().outputPath('tile-rewound.png') });
			await hers.setViewportSize({ width: 390, height: 780 });
			await hers.evaluate(() => document.documentElement.classList.add('dark'));
			await hers.waitForTimeout(500);
			await expect(bar(hers)).toBeInViewport({ ratio: 1 });
			await hers.screenshot({ path: test.info().outputPath('phone.png') });
			await hers.setViewportSize({ width: 1280, height: 720 });
		});

		await test.step('the volume and deafen count there as well', async () => {
			const level = () =>
				hers.evaluate(async () => {
					const { rewoundSound } = window as unknown as { rewoundSound: AnalyserNode };
					await new Promise((done) => setTimeout(done, 600));
					const samples = new Float32Array(rewoundSound.fftSize);
					rewoundSound.getFloatTimeDomainData(samples);
					return Math.max(...samples.map(Math.abs));
				});
			expect(await level()).toBeGreaterThan(0.1);
			await hers.getByTitle('Deafen', { exact: true }).click();
			expect(await level()).toBe(0);
			await hers.getByTitle('Undeafen').click();
			expect(await level()).toBeGreaterThan(0.1);
			expect((await audible(hers)).sort()).toEqual([false, true]);
		});

		await test.step('and live again', async () => {
			await bar(hers).getByRole('button', { name: 'Live' }).click();
			await expect(hers.getByTestId('rewound')).toHaveCount(0);
			await expect.poll(() => audible(hers)).toEqual([true, true]);
			const [mine, other] = await Promise.all([
				watchClock(hers, false, 1000),
				watchClock(his, false, 1000)
			]);
			expect(Math.abs(mine.picture! - other.picture!)).toBeLessThanOrEqual(1);
		});

		await test.step('with the keyboard, which keeps the focus', async () => {
			await expand(hers);
			const slider = bar(hers).getByRole('slider', { name: 'How far back' });
			await slider.focus();
			await hers.keyboard.press('ArrowLeft');
			await hers.keyboard.press('ArrowLeft');
			await expect(bar(hers).getByTestId('behind')).toHaveText(/^-0:(0[89]|1[01])$/);
			const live = bar(hers).getByRole('button', { name: 'Live' });
			await live.focus();
			await hers.keyboard.press('Enter');
			await expect(hers.getByTestId('rewound')).toHaveCount(0);
			await expect(live).toBeFocused();
		});

		await test.step('nothing of it is left once the stream is over', async () => {
			await back(hers);
			await expect(hers.getByTestId('rewound')).toHaveCount(1);
			await bot.leave();
			await expect(hers.getByTestId('rewound')).toHaveCount(0);
			await expect(bar(hers)).toHaveCount(0);
		});
	} finally {
		bot.kill();
	}
});

test('subtitles belong to the picture, also some seconds back', async ({ browser }) => {
	test.setTimeout(120_000);
	const { people, space, token } = await setUp(['Maren']);
	const hers = await people[0].open(browser, space.url('Lake'));
	await join(hers);
	const bot = startCallBot(token, space.channels.Lake, {
		SOURCE: await makeFilm(90),
		LIVE: '1',
		VERSIONS: JSON.stringify([VP8])
	});
	try {
		await expect(hers.getByRole('button', { name: 'Picture and sound' })).toHaveCount(1);
		await choose(hers, 'Subtitles', { label: 'English' });
		await expand(hers);
		await expect.poll(() => available(hers), { timeout: 40_000 }).toBeGreaterThan(20);
		const number = async () =>
			Number(/\d+/.exec((await hers.getByTestId('subtitles').textContent()) ?? '')?.[0]);
		const liveAgree = await agreement(hers);
		const live = await number();
		await back(hers);
		await hers.waitForTimeout(1000);
		expect(live - (await number())).toBeGreaterThanOrEqual(10 / CUE_SECONDS - 2);
		const agree = await agreement(hers);
		test.info().annotations.push({
			type: 'subtitles agree, live and back',
			description: JSON.stringify([liveAgree, agree])
		});
		expect(agree).toBeGreaterThan(Math.min(0.75, liveAgree - 0.15));
		await hers.screenshot({ path: test.info().outputPath('subtitles.png') });
	} finally {
		bot.kill();
	}
});

test('no going back in what is not live, or if the bot or the viewer says no', async ({
	browser
}) => {
	test.setTimeout(150_000);
	const { people, space, token } = await setUp(['Maren']);
	const hers = await people[0].open(browser, space.url('Lake'));
	const offers = async (env: Record<string, string>) => {
		const bot = startCallBot(token, space.channels.Lake, { CLOCK: '1', ...env });
		try {
			await expect
				.poll(async () => (await watchClock(hers, false, 300)).width, { timeout: 25_000 })
				.toBeGreaterThan(0);
			// It would be there after five.
			await hers.waitForTimeout(9000);
			return await bar(hers).count();
		} finally {
			await bot.leave();
			bot.kill();
		}
	};
	await join(hers);
	expect(await offers({})).toBe(0);
	expect(await offers({ LIVE: '1', REWIND: '0' })).toBe(0);
	expect(await offers({ LIVE: '1', REWIND: '1' })).toBe(1);

	await hers.goto('/settings?tab=video');
	await hers.getByRole('button', { name: 'Video', exact: true }).first().click();
	const setting = hers.getByRole('combobox', { name: /Rewind live streams/ });
	await expect(setting).toHaveValue('5');
	await setting.scrollIntoViewIfNeeded();
	await hers.screenshot({ path: test.info().outputPath('setting.png') });
	await setting.selectOption('Off');
	await hers.goto(space.url('Lake'));
	await join(hers);
	expect(await offers({ LIVE: '1' })).toBe(0);
});

test('a shared screen can be rewound only if the person allows it', async ({ browser }) => {
	test.setTimeout(150_000);
	const { people, space } = await setUp(['Maren', 'Teo']);
	const [hers, his] = await Promise.all(people.map((p) => p.open(browser, space.url('Lake'))));
	await join(hers);
	await join(his);
	const share = async (allow: boolean) => {
		await hers.getByRole('button', { name: 'Share' }).click();
		const box = hers.getByRole('checkbox', { name: 'Let viewers rewind your screen' });
		await expect(box).not.toBeChecked();
		if (allow) await box.check();
		await hers.screenshot({ path: test.info().outputPath('share.png') });
		await hers.getByRole('button', { name: 'Share your screen' }).click();
		await expect(his.getByRole('button', { name: 'Picture and sound' })).toHaveCount(1);
	};
	await share(false);
	await his.waitForTimeout(9000);
	await expect(bar(his)).toHaveCount(0);
	await hers.getByRole('button', { name: 'Stop sharing' }).click();
	await expect(his.getByRole('button', { name: 'Picture and sound' })).toHaveCount(0);

	await hers.reload();
	await join(hers);
	await share(true);
	await expect(bar(his)).toHaveCount(1, { timeout: 20_000 });
	await expand(his);
	await expect.poll(() => available(his), { timeout: 40_000 }).toBeGreaterThan(14);
	await back(his);
	const canvas = his.getByTestId('rewound');
	await expect
		.poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.width), { timeout: 10_000 })
		.toBeGreaterThan(300);
	await his.screenshot({ path: test.info().outputPath('screen.png') });
	// Their voice is not part of what is rewound.
	expect(await audible(his)).toContain(true);
	expect(await tones(his)).toBeTruthy();
	await hers.getByRole('button', { name: 'Stop sharing' }).click();
	await expect(canvas).toHaveCount(0);
	await expect(bar(his)).toHaveCount(0);
});
