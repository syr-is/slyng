import { expect, test, type Page } from '@playwright/test';
import { picture, startCallBot, tones } from '../lib/call-bot';
import { ENGLISH, makeClip, makeFilm, SPANISH } from '../lib/film';
import { makeServer, signUp, type Person } from '../lib/people';

const VERSIONS = [
	{ codec: 'h264', height: 720, bitrate: 2_500_000 },
	{ codec: 'vp9', height: 480, bitrate: 1_000_000 },
	{ codec: 'vp8', height: 240, bitrate: 400_000 }
];

let film: string;
test.beforeAll(async () => {
	film = await makeFilm();
});

const join = (page: Page) => page.getByRole('button', { name: 'Join voice' }).click();
/** The one of the bot, as people have no choices for their camera. */
const openMenu = (page: Page) =>
	page.getByRole('button', { name: 'Picture and sound' }).click({ force: true });
const choose = (page: Page, menu: string, choice: string | { label: string }) =>
	page.getByRole('combobox', { name: menu }).selectOption(choice);

/** The test picture, in this size, and it moves. */
async function shows(page: Page, width: number) {
	await expect(async () => {
		const seen = await picture(page);
		expect(seen).toMatchObject({ width, bars: 6 });
		expect(seen.moving).toBeGreaterThan(0.005);
	}).toPass({ timeout: 25_000 });
}

/** This tone from the bot, and not the other. */
async function hears(page: Page, tone: number) {
	await expect(async () => {
		const all = await tones(page);
		const near = [ENGLISH, SPANISH].filter((hz) => all.some((heard) => Math.abs(heard - hz) < 15));
		expect(near).toEqual([tone]);
	}).toPass({ timeout: 15_000 });
}

/** How much later a subtitle comes than its picture, in milliseconds: the middle of several. */
const subtitleDelay = (page: Page, word: string) =>
	page.evaluate(async (word) => {
		const video = [...document.querySelectorAll('video')]
			.filter((el) => !el.muted && el.videoWidth)
			.sort((a, b) => b.videoWidth - a.videoWidth)[0];
		const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
		const context = canvas.getContext('2d', { willReadFrequently: true })!;
		const isWhite = () => {
			context.drawImage(video, 0, 0, 64, 36);
			return context.getImageData(32, 18, 1, 1).data[0] > 128;
		};
		const isOdd = () => {
			const text = document.querySelector('[data-testid=subtitles]')?.textContent?.trim() ?? '';
			const number = new RegExp(`^${word} (\\d+) `).exec(text)?.[1];
			return number === undefined ? undefined : Number(number) % 2 === 1;
		};
		// When each last changed, and to what.
		const looks = [isWhite, isOdd].map((look) => ({
			look,
			last: look(),
			changes: [] as { at: number; to: boolean }[]
		}));
		const until = performance.now() + 13_000;
		while (performance.now() < until) {
			for (const one of looks) {
				const now = one.look();
				if (now === one.last || now === undefined) continue;
				one.last = now;
				one.changes.push({ at: performance.now(), to: now });
			}
			await new Promise((r) => setTimeout(r, 15));
		}
		const [pictures, texts] = looks.map(({ changes }) => changes);
		const delays = texts.map(({ at, to }) => {
			const near = pictures.filter((p) => p.to === to).map((p) => at - p.at);
			return near.sort((a, b) => Math.abs(a) - Math.abs(b))[0] ?? Infinity;
		});
		return delays.length < 4 ? NaN : delays.sort((a, b) => a - b)[delays.length >> 1];
	}, word);
/** Apart by less than people notice in a subtitle. */
const IN_TIME = 500;

async function setUp(names: string[]) {
	const people = await Promise.all(names.map((n) => signUp(n)));
	const [owner, ...members] = people as [Person, ...Person[]];
	const space = await makeServer(owner, members, [{ name: 'Cinema', type: 'voice' }]);
	const username = `cinema_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const { bot, token } = await owner.ok('POST', '/bots', { username, display_name: 'Projector' });
	await owner.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	return { people, space, token: token as string };
}

test('a bot offers formats, sizes, sound tracks and subtitles, and each viewer picks', async ({
	browser
}) => {
	test.setTimeout(300_000);
	const { people, space, token } = await setUp(['Maren', 'Teo']);
	const hers = await people[0].open(browser, space.url('Cinema'));
	await join(hers);
	const bot = startCallBot(token, space.channels.Cinema, {
		SOURCE: film,
		VERSIONS: JSON.stringify(VERSIONS),
		CONTROLS: 'pause,seek'
	});
	const runs = (...encoders: string[]) =>
		expect.poll(() => bot.encoders(), { timeout: 25_000 }).toEqual(encoders);

	try {
		await test.step('as big as it is shown, by itself', async () => {
			await shows(hers, 426);
			await hears(hers, ENGLISH);
			await runs('libvpx');
			await hers.setViewportSize({ width: 1700, height: 900 });
			await hers.getByTitle('Expand').first().click({ force: true });
			await shows(hers, 854);
			await runs('libvpx-vp9');
			await hers.screenshot({ path: test.info().outputPath('auto.png') });
		});

		await test.step('each of the formats', async () => {
			await openMenu(hers);
			await hers.screenshot({ path: test.info().outputPath('menu.png') });
			await choose(hers, 'Format', 'VP8');
			await shows(hers, 426);
			await runs('libvpx');
			await choose(hers, 'Format', 'H264');
			await shows(hers, 1280);
			await runs('libx264');
			await choose(hers, 'Format', 'VP9');
			await shows(hers, 854);
			await runs('libvpx-vp9');
			// No VP9 in that size, so the format is free again.
			await choose(hers, 'Quality', '720p, 30 fps');
			await expect(hers.getByRole('combobox', { name: 'Format' })).toHaveValue('');
			await shows(hers, 1280);
		});

		const his = await people[1].open(browser, space.url('Cinema'));
		await test.step('two people with different choices', async () => {
			await join(his);
			await shows(his, 426);
			await openMenu(his);
			await choose(his, 'Quality', '240p, 30 fps');
			await choose(his, 'Sound', { label: 'Spanish' });
			await Promise.all([shows(his, 426), shows(hers, 1280)]);
			await hears(his, SPANISH);
			await hears(hers, ENGLISH);
			await runs('libvpx', 'libx264');
		});

		await test.step('subtitles at the right time, in their language, as text', async () => {
			await expect(hers.getByTestId('subtitles')).toHaveCount(0);
			await choose(hers, 'Subtitles', { label: 'English' });
			await choose(his, 'Subtitles', { label: 'Spanish' });
			await expect(hers.getByTestId('subtitles').first()).toContainText('&lt;i&gt;');
			const delays = await Promise.all([
				subtitleDelay(hers, 'English'),
				subtitleDelay(his, 'Spanish')
			]);
			test.info().annotations.push({ type: 'subtitle delays', description: delays.join(', ') });
			for (const delay of delays) expect(Math.abs(delay)).toBeLessThan(IN_TIME);
			await his.screenshot({ path: test.info().outputPath('subtitles.png') });
		});

		await test.step('and after a jump', async () => {
			bot.tell('seek 120000');
			await expect(hers.getByTestId('subtitles').first()).toContainText(/English 6\d/);
			await shows(hers, 1280);
			expect(Math.abs(await subtitleDelay(hers, 'English'))).toBeLessThan(IN_TIME);
			await choose(hers, 'Subtitles', 'Off');
			await expect(hers.getByTestId('subtitles')).toHaveCount(0);
		});

		await test.step('the buttons on the picture, which work for everyone', async () => {
			await hers.keyboard.press('Escape');
			const [bar, other] = [hers, his].map((page) => page.getByRole('group', { name: 'Playback' }));
			await bar.getByRole('button', { name: 'Pause' }).click();
			await expect(other.getByRole('button', { name: 'Play' })).toBeVisible();
			await expect.poll(() => bot.last?.state).toBe('paused');
			await bar.getByRole('slider', { name: 'Position' }).fill('30');
			await hers.screenshot({ path: test.info().outputPath('controls.png') });
			// His picture is too small for the slider until he makes it bigger.
			await his.screenshot({ path: test.info().outputPath('controls-small.png') });
			await his.getByTitle('Expand').first().click({ force: true });
			await expect(other.getByRole('slider', { name: 'Position' })).toHaveValue('30');
			await his.getByTitle('Fullscreen').click({ force: true });
			await his.getByTitle('Leave fullscreen').click();
			await bar.getByRole('button', { name: 'Play' }).click();
			await expect.poll(() => bot.last?.state).toBe('playing');
			await shows(hers, 1280);
		});

		await test.step('on a phone and with the keyboard', async () => {
			await his.keyboard.press('Escape');
			await his.setViewportSize({ width: 390, height: 780 });
			const menu = his.getByRole('combobox', { name: 'Subtitles' });
			// The tiles are put in other places first.
			await expect(async () => {
				await his.getByRole('button', { name: 'Picture and sound' }).focus();
				await his.keyboard.press('Enter');
				await expect(menu).toBeInViewport({ ratio: 1, timeout: 1000 });
			}).toPass();
			await expect(his.getByRole('slider', { name: 'Volume' })).toBeInViewport({ ratio: 1 });
			await his.evaluate(() => document.documentElement.classList.add('dark'));
			await his.waitForTimeout(500);
			await his.screenshot({ path: test.info().outputPath('phone.png') });
			await his.keyboard.press('Escape');
			await expect(menu).toHaveCount(0);
			await his.screenshot({ path: test.info().outputPath('phone-subtitles.png') });
			await his.setViewportSize({ width: 1280, height: 720 });
		});

		await test.step('with fingers: the buttons go away, and it fills the screen', async () => {
			await his.getByTitle('Disconnect').click();
			const page = await people[1].open(browser, space.url('Cinema'), {
				viewport: { width: 390, height: 780 },
				hasTouch: true,
				isMobile: true
			});
			await join(page);
			const bar = page.getByRole('group', { name: 'Playback' });
			const video = page.locator('video').last();
			await expect(bar).toHaveCSS('opacity', '0', { timeout: 20_000 });
			// A tap where a hidden button is only shows it.
			const box = (await bar.getByRole('button', { name: 'Pause' }).boundingBox())!;
			await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
			await expect(bar).toHaveCSS('opacity', '1');
			expect(bot.last?.state).toBe('playing');
			await page.getByTitle('Fullscreen').tap();
			const whole = page.getByRole('group', { name: /full screen$/ });
			await expect.poll(() => whole.boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 780 });
			await page.getByRole('button', { name: 'Turn sideways' }).tap();
			await expect.poll(async () => (await video.boundingBox())!.height).toBeGreaterThan(700);
			await page.screenshot({ path: test.info().outputPath('sideways.png') });
			await expect(bar).toHaveCSS('opacity', '0', { timeout: 10_000 });
			await page.touchscreen.tap(195, 390);
			await page.getByTitle('Leave fullscreen').tap();
			await expect(whole).toHaveCount(0);
			await page.context().close();
			await join(his);
		});

		await test.step('nothing is encoded that nobody watches', async () => {
			await his.getByTitle('Disconnect').click();
			await runs('libx264');
			await hers.getByTitle('Disconnect').click();
			await runs();
			expect(bot.last?.state).toBe('playing');
			await join(hers);
			await shows(hers, 854);
		});

		await test.step('the bot stops', async () => {
			expect(await bot.leave()).toBe(0);
			await expect.poll(async () => (await picture(hers)).width).toBe(0);
			await expect(hers.getByRole('button', { name: 'Picture and sound' })).toHaveCount(0);
		});
	} finally {
		bot.kill();
	}
});

/** For each sound that this page plays, whether it can be heard. */
const audible = (page: Page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('audio')]
			.filter((el) => el.srcObject)
			.map((el) => !el.muted && el.volume > 0)
	);

test('a person shares a video file and their screen', async ({ browser }) => {
	test.setTimeout(180_000);
	const { people, space } = await setUp(['Maren', 'Teo']);
	const [hers, his] = await Promise.all(people.map((p) => p.open(browser, space.url('Cinema'))));
	await join(hers);
	await join(his);
	await expect.poll(() => audible(his)).toEqual([true]);

	await test.step('a file, in the size they chose, with its sound', async () => {
		await hers.getByRole('button', { name: 'Share' }).click();
		await hers.getByRole('combobox', { name: 'Quality' }).selectOption('480p');
		await hers.screenshot({ path: test.info().outputPath('share.png') });
		const chooser = hers.waitForEvent('filechooser');
		await hers.getByRole('button', { name: 'Share a video file' }).click();
		await (await chooser).setFiles(await makeClip());
		await shows(his, 853);
		await hears(his, ENGLISH);
	});

	await test.step('their voice and the file are two sounds, and deafen stops both', async () => {
		await expect.poll(() => audible(his)).toEqual([true, true]);
		await his.getByTitle('Deafen', { exact: true }).click();
		await expect.poll(() => audible(his)).toEqual([false, false]);
		await his.getByTitle('Undeafen').click();
		await expect.poll(() => audible(his)).toEqual([true, true]);
	});

	await test.step('they pause, jump and stop it', async () => {
		const bar = hers.getByRole('group', { name: 'Shared video' });
		await expect(bar).toContainText('Holiday.webm');
		await bar.getByRole('button', { name: 'Pause' }).click();
		await expect.poll(async () => (await picture(his)).moving, { timeout: 15_000 }).toBe(0);
		await bar.getByRole('slider', { name: 'Position' }).fill('40');
		await expect(bar).toContainText('0:40');
		await hers.screenshot({ path: test.info().outputPath('sharing.png') });
		await bar.getByRole('button', { name: 'Play' }).click();
		await shows(his, 853);
		await hears(his, ENGLISH);
		await hers.getByRole('button', { name: 'Stop sharing' }).click();
		await expect.poll(async () => (await picture(his)).width).toBe(0);
		await expect.poll(() => audible(his)).toEqual([true]);
		await expect(bar).toHaveCount(0);
	});

	await test.step('their screen, at the frame rate they chose', async () => {
		await hers.getByRole('button', { name: 'Share' }).click();
		await hers.getByRole('combobox', { name: 'Frame rate' }).selectOption('15 fps');
		await hers.getByRole('button', { name: 'Share your screen' }).click();
		await expect
			.poll(async () => (await picture(his)).width, { timeout: 20_000 })
			.toBeGreaterThan(0);
		const rates = await hers.evaluate(() =>
			[...document.querySelectorAll('video')]
				.flatMap((el) => (el.srcObject as MediaStream | null)?.getVideoTracks() ?? [])
				.map((track) => track.getSettings().frameRate)
		);
		expect(rates).toContain(15);
	});
});

test('a moderator ends deafening and muting, and streams go on where they were', async ({
	browser
}) => {
	test.setTimeout(180_000);
	const { people, space, token } = await setUp(['Maren', 'Teo']);
	const [maren, teo] = people;
	const [hers, his] = await Promise.all(people.map((p) => p.open(browser, space.url('Cinema'))));
	const limit = (method: string, what: string) =>
		maren.ok(method, `/servers/${space.id}/members/${encodeURIComponent(teo.did)}/${what}`);
	await join(his);

	await test.step('a bot, for someone who was deafened', async () => {
		const bot = startCallBot(token, space.channels.Cinema, {
			SOURCE: film,
			VERSIONS: JSON.stringify(VERSIONS)
		});
		try {
			await shows(his, 426);
			await limit('PUT', 'deafen');
			await expect(his.getByText('A moderator deafened you')).toBeVisible();
			await expect.poll(async () => (await picture(his)).moving, { timeout: 15_000 }).toBe(0);
			await limit('DELETE', 'deafen');
			await shows(his, 426);
			await hears(his, ENGLISH);
		} finally {
			bot.kill();
		}
	});

	await test.step('the sound of a file, from someone who was muted', async () => {
		await join(hers);
		await his.getByRole('button', { name: 'Share' }).click();
		await his.getByRole('combobox', { name: 'Quality' }).selectOption('480p');
		const chooser = his.waitForEvent('filechooser');
		await his.getByRole('button', { name: 'Share a video file' }).click();
		await (await chooser).setFiles(await makeClip());
		await shows(hers, 853);
		await hears(hers, ENGLISH);
		await limit('PUT', 'mute');
		await expect.poll(() => tones(hers)).toEqual([]);
		await shows(hers, 853);
		await limit('DELETE', 'mute');
		await hears(hers, ENGLISH);
	});
});
