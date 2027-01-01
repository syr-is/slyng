import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { picture, soundDelay } from '../lib/call-bot';
import { makeServer, signUp } from '../lib/people';
import { hasCalls, isMissing, startPython, stopPython } from '../lib/python';
import { startStation } from '../lib/station';

/**
 * Whether a bot in three calls keeps its memory, and its sound and picture together. Takes as many
 * minutes as `LONG_RUN` says, and only runs with that.
 */
const MINUTES = Number(process.env.LONG_RUN ?? 0);
test.skip(!MINUTES, 'Set LONG_RUN to a number of minutes');
test.skip(isMissing() || !hasCalls(), 'Needs slyng-bot-media in the .venv of slyng-bot');

test.afterEach(async ({ browser }) => {
	stopPython();
	await Promise.all(browser.contexts().map((context) => context.close()));
});

test('a bot in three calls for a long time', async ({ browser }) => {
	test.setTimeout((MINUTES + 5) * 60_000);
	const people = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Ines')]);
	const names = ['Workbench', 'Garden', 'Kitchen'];
	const space = await makeServer(
		people[0],
		people.slice(1),
		names.map((name) => ({ name, type: 'voice' as const }))
	);
	const pages: Page[] = [];
	for (const [i, person] of people.entries()) {
		const page = await person.open(browser, space.url(names[i]));
		await page.getByRole('button', { name: 'Join voice' }).click();
		pages.push(page);
	}
	const station = await startStation();
	try {
		const [ONE, TWO, THREE] = names.map((name) => space.channels[name]);
		const env = { ONE, TWO, THREE, FILM: station.url };
		const script = 'apps/slyng/e2e/lib/python-call-bot.py';
		const bot = await startPython(people[0], space.id, script, 'Telly', env);
		await expect.poll(() => bot.text, { timeout: 30_000 }).toContain('playing 2 None');

		/** Memory in MB, processor seconds so far, and seconds each player stood still. */
		const began = { clock: 0, positions: [0, 0] };
		const look = async (i: number) => {
			bot.tell(`where ${i}`);
			await expect.poll(() => bot.text).toContain(`done where ${i}`);
			const clock = performance.now() / 1000;
			const [, ...at] = new RegExp(`at (\\S+) (\\S+) where ${i}\\n`).exec(bot.text)!;
			const [one, three] = at.map(Number);
			if (!i) Object.assign(began, { clock, positions: [one, three] });
			const passed = clock - began.clock;
			const stalled = [one, three].map((at, j) => +(passed - (at - began.positions[j])).toFixed(2));
			const ps = execFileSync('ps', ['-o', 'rss=,time=', '-p', String(bot.pid)]).toString();
			const [rss, time] = ps.trim().split(/\s+/);
			return { mb: Math.round(Number(rss) / 1024), time, stalled };
		};
		const shown = () => Promise.all(pages.map(async (page) => (await picture(page)).moving > 0));

		// What it only needs once is there after a minute.
		await pages[0].waitForTimeout(Math.min(60_000, MINUTES * 10_000));
		const looks = [await look(0)];
		const delays = [Math.round(await soundDelay(pages[0]))];
		console.log(0, JSON.stringify(looks[0]), `sound ${delays[0]} ms after the picture`);
		for (let i = 1; i <= MINUTES; i++) {
			await pages[0].waitForTimeout(began.clock * 1000 + i * 60_000 - performance.now());
			looks.push(await look(i));
			const moves = await shown();
			console.log(i, JSON.stringify(looks[i]), moves.join(' '));
			expect(moves).toEqual([true, true, true]);
		}
		delays.push(Math.round(await soundDelay(pages[0])));
		console.log(`sound ${delays[1]} ms after the picture`);

		const last = looks.at(-1)!;
		expect(last.mb - looks[0].mb).toBeLessThan(15);
		// Positions follow the clock, so this only finds stalls, and not a slow drift.
		for (const stalled of last.stalled) expect(Math.abs(stalled)).toBeLessThan(2);
		for (const delay of delays) expect(Math.abs(delay)).toBeLessThan(150);
		expect(bot.text).not.toMatch(/Error|Traceback|failed/);
	} finally {
		station.stop();
	}
});
