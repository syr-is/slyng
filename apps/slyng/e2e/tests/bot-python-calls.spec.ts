import { expect, test, type Page } from '@playwright/test';
import { peopleInCall } from '../lib/call';
import { picture, tones } from '../lib/call-bot';
import { ENGLISH, makeFilm } from '../lib/film';
import { makeServer, signUp } from '../lib/people';
import { hasCalls, isMissing, startPython, stopPython } from '../lib/python';

test.skip(isMissing() || !hasCalls(), 'Needs slyng-bot-media in the .venv of slyng-bot');

test.afterEach(async ({ browser }) => {
	stopPython();
	await Promise.all(browser.contexts().map((context) => context.close()));
});

const shows = (page: Page, width: number, bars: boolean, hertz: number) =>
	expect(async () => {
		const seen = await picture(page);
		expect(seen).toMatchObject({ width });
		expect(seen.bars === 6).toBe(bars);
		expect(seen.moving).toBeGreaterThan(0.005);
		expect((await tones(page)).some((hz) => Math.abs(hz - hertz) < 15)).toBe(true);
	}).toPass({ timeout: 30_000 });
const showsFilm = (page: Page) => shows(page, 640, true, ENGLISH);
const showsOther = (page: Page) => shows(page, 480, false, 880);
const stands = (page: Page) => expect.poll(async () => (await picture(page)).moving).toBe(0);

test('a bot in Python shows one thing in two calls, and another in a third', async ({
	browser
}) => {
	test.setTimeout(240_000);
	const [maren, teo, ines] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Ines')]);
	const names = ['Workbench', 'Garden', 'Kitchen'];
	const space = await makeServer(
		maren,
		[teo, ines],
		names.map((name) => ({ name, type: 'voice' as const }))
	);
	const [one, two, three] = names.map((name) => space.channels[name]);
	const script = 'apps/slyng/e2e/lib/python-call-bot.py';
	const env = { ONE: one, TWO: two, THREE: three, FILM: await makeFilm() };
	const bot = await startPython(maren, space.id, script, 'Telly', env);
	const pages: Page[] = [];
	for (const [i, person] of [maren, teo, ines].entries()) {
		const page = await person.open(browser, space.url(names[i]));
		await page.getByRole('button', { name: 'Join voice' }).click();
		await expect(page.getByText('Encrypted', { exact: true })).toBeVisible({ timeout: 30_000 });
		pages.push(page);
	}
	const [hers, his, theirs] = pages;

	const tell = async (command: string) => {
		bot.tell(command);
		await expect.poll(() => bot.text, { timeout: 30_000 }).toContain(`done ${command}`);
	};
	await expect.poll(() => bot.text, { timeout: 30_000 }).toContain('playing 2 None');
	await Promise.all([showsFilm(hers), showsFilm(his), showsOther(theirs)]);
	expect(bot.text).toContain('viewers True');
	await expect(hers.locator('[data-voice-channel-users]').getByText('Telly')).toHaveCount(3);

	await test.step('it hears people', async () => {
		await tell('listen');
		expect(Number(/heard (\d+)/.exec(bot.text)?.[1])).toBeGreaterThan(1000);
	});

	await test.step('a pause in one call, and going on with the other', async () => {
		await tell('pause one');
		expect(bot.text).toContain('done pause one paused playing playing 2');
		await stands(hers);
		await showsFilm(his);
		await tell('resume one');
		await showsFilm(hers);
	});

	await test.step('a pause of the broadcast is for both', async () => {
		await tell('pause all');
		await Promise.all([stands(hers), stands(his)]);
		await showsOther(theirs);
		await tell('resume all');
		await Promise.all([showsFilm(hers), showsFilm(his)]);
	});

	await test.step('only the broadcast can seek', async () => {
		await tell('seek one');
		expect(bot.text).toContain('refused shared');
		await tell('seek all');
		await Promise.all([showsFilm(hers), showsFilm(his), showsOther(theirs)]);
	});

	await test.step('a player of its own for one of them', async () => {
		await tell('own player');
		expect(bot.text).toMatch(/done own player playing playing playing 1/);
		await Promise.all([showsFilm(hers), showsOther(his)]);
	});

	await test.step('it leaves one call, and then all', async () => {
		const isIn = async (channel: string) => Object.keys(await peopleInCall(channel)).length === 2;
		await tell('leave one');
		await expect.poll(() => isIn(one)).toBe(false);
		await showsOther(his);
		const listed = hers.locator('[data-voice-channel-users]').getByText('Telly');
		await expect(listed).toHaveCount(2);
		bot.tell('');
		await expect.poll(() => bot.text, { timeout: 15_000 }).toContain('closed 0');
		for (const channel of [two, three]) await expect.poll(() => isIn(channel)).toBe(false);
		await expect(listed).toHaveCount(0);
	});
	expect(bot.text).not.toMatch(/Error|Traceback|failed/);
});
