import { expect, test, type Page } from '@playwright/test';
import { picture, soundDelay, startCallBot, tones } from '../lib/call-bot';
import { eavesdrop, framesShown, received } from '../lib/call';
import { makeServer, signUp, type Person } from '../lib/people';
import { startStation } from '../lib/station';

const TONE = 440;

const join = (page: Page) => page.getByRole('button', { name: 'Join voice' }).click();

/** A voice channel with a bot allowed in it. */
async function setUp(names: string[]) {
	const people = await Promise.all(names.map((n) => signUp(n)));
	const [owner, ...members] = people as [Person, ...Person[]];
	const space = await makeServer(owner, members, [{ name: 'Workbench', type: 'voice' }]);
	const username = `player_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const { bot, token } = await owner.ok('POST', '/bots', { username, display_name: 'Player' });
	await owner.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	return { people, space, bot, token: token as string };
}

/** The bot's test picture moves on this page, and its tone is playing. */
async function showsBot(page: Page) {
	await expect(async () => {
		const seen = await picture(page);
		expect(seen.width).toBe(1280);
		expect(seen.bars).toBe(6);
		expect(seen.moving).toBeGreaterThan(0.005);
	}).toPass({ timeout: 20_000 });
	// In two seconds. Others joining, or a slow machine, can hold it up.
	await expect.poll(() => framesShown(page), { timeout: 30_000 }).toBeGreaterThan(15);
	await expect(async () => {
		const near = (await tones(page)).filter((hz) => Math.abs(hz - TONE) < 15);
		expect(near).toHaveLength(1);
	}).toPass({ timeout: 15_000 });
}

test('a bot shares video and sound, and hears people, as others come and go', async ({
	browser
}) => {
	test.setTimeout(180_000);
	const { people, space, token } = await setUp(['Maren', 'Teo']);
	const [maren, teo] = people;
	const hers = await maren.open(browser, space.url('Workbench'));
	await join(hers);
	await expect(hers.getByText('Encrypted', { exact: true })).toBeVisible();
	await hers.getByTitle('Turn on camera').click();
	const bot = startCallBot(token, space.channels.Workbench, { TONE: String(TONE) });

	/** Beeps with silence in between: noise from a wrong key would never be quiet. */
	const botHears = async (person: Person) => {
		await expect(async () => {
			const heard = await bot.listen(person.did);
			expect(heard.packets).toBeGreaterThan(100);
			expect(heard.peak).toBeGreaterThan(0.05);
			expect(heard.quiet).toBeGreaterThan(0.3);
		}).toPass({ timeout: 20_000 });
	};
	const botSees = async (person: Person) => {
		const before = bot.last?.seen[person.did]?.moved ?? 0;
		await expect.poll(() => bot.last?.seen[person.did]?.moved ?? 0).toBeGreaterThan(before + 20);
	};
	const step = (name: string, check: () => Promise<void>) => test.step(name, check);

	try {
		await step('two people', async () => {
			await showsBot(hers);
			await botHears(maren);
			await botSees(maren);
			await hers.screenshot({ path: test.info().outputPath('bot.png') });
		});

		const codeOfTwo = bot.last!.code;
		const his = await teo.open(browser, space.url('Workbench'));
		await step('a third joins', async () => {
			await join(his);
			await expect.poll(() => bot.last?.members.filter((m) => m.ready).length).toBe(2);
			expect(bot.last!.code).not.toBe(codeOfTwo);
			// Past the moment everyone switches to their new key.
			await hers.waitForTimeout(1500);
			await Promise.all([showsBot(hers), showsBot(his), botHears(maren), botHears(teo)]);
			await botSees(maren);
		});

		await step('and leaves', async () => {
			await his.getByTitle('Disconnect').click();
			await expect.poll(() => bot.last?.members.length).toBe(1);
			await expect.poll(() => bot.last?.code).toBe(codeOfTwo);
			await hers.waitForTimeout(1500);
			const missed = bot.last!.undecryptable;
			await Promise.all([showsBot(hers), botHears(maren), botSees(maren)]);
			expect(bot.last!.undecryptable).toBe(missed);
		});

		await step('the bot stops', async () => {
			expect(await bot.leave()).toBe(0);
			await expect.poll(async () => (await picture(hers)).width).toBeLessThan(1280);
		});
	} finally {
		bot.kill();
	}
});

test('a bot plays a live stream, with sound and picture together', async ({ browser }) => {
	test.setTimeout(240_000);
	const { people, space, token } = await setUp(['Maren']);
	const hers = await people[0].open(browser, space.url('Workbench'));
	await join(hers);
	const station = await startStation();
	const bot = startCallBot(token, space.channels.Workbench, { SOURCE: station.url });
	const inSync = async (when: string) => {
		await showsBot(hers);
		// New timings take a moment to reach her browser, longer when it's busy.
		const delays: number[] = [];
		do {
			await hers.waitForTimeout(6000);
			delays.push(Math.round(await soundDelay(hers)));
		} while (Math.abs(delays.at(-1) as number) >= 150 && delays.length < 4);
		expect(Math.abs(delays.at(-1) as number), `${when}: ${delays.join(', ')} ms`).toBeLessThan(150);
	};
	const state = (name: string) =>
		expect.poll(() => bot.last?.state, { timeout: 40_000 }).toBe(name);

	try {
		await test.step('from the start', () => inSync('at first'));
		await test.step('after a pause', async () => {
			bot.tell('pause');
			await state('paused');
			await hers.waitForTimeout(4000);
			expect((await picture(hers)).moving).toBe(0);
			bot.tell('resume');
			await state('playing');
			await inSync('after a pause');
		});
		await test.step('after the station was away', async () => {
			station.setAway(true);
			await state('buffering');
			await hers.waitForTimeout(4000);
			station.setAway(false);
			await state('playing');
			await inSync('after a stall');
		});
	} finally {
		bot.kill();
		station.stop();
	}
});

test('without the right key a bot gets nothing, and neither does the server', async ({
	browser
}) => {
	test.setTimeout(120_000);
	const { people, space, token } = await setUp(['Maren', 'Teo']);
	const [maren, teo] = people;
	const [hers, his] = await Promise.all(
		[maren, teo].map((p) => p.open(browser, space.url('Workbench')))
	);
	await join(hers);
	await join(his);
	await hers.getByTitle('Turn on camera').click();
	await expect.poll(() => framesShown(his), { timeout: 20_000 }).toBeGreaterThan(5);

	const bot = startCallBot(token, space.channels.Workbench, {
		WRONG_KEY: '1',
		TONE: String(TONE)
	});
	try {
		await expect.poll(() => bot.last?.undecryptable ?? 0, { timeout: 30_000 }).toBeGreaterThan(300);
		expect(bot.last!.heard).toEqual({});
		expect(bot.last!.seen).toEqual({});
		// Its own picture arrives here, but there is no key that opens it.
		const operator = await eavesdrop(browser, space.channels.Workbench, 'did:web:operator.example');
		await expect
			.poll(async () => (await received(operator)).framesReceived, { timeout: 20_000 })
			.toBeGreaterThan(60);
		const { encryption } = await received(operator);
		// Two microphones, a camera, and the bot's picture and sound.
		expect(encryption).toEqual([1, 1, 1, 1, 1]);
		// A VP8 decoder makes something of almost anything, so look at what it
		// shows: noise, not the test picture. And noise is all there is to hear.
		for (const page of [operator, hers, his]) {
			expect((await picture(page)).bars).toBeLessThan(3);
			expect((await tones(page)).filter((hz) => Math.abs(hz - TONE) < 15)).toEqual([]);
		}
		await operator.screenshot({ path: test.info().outputPath('operator.png') });
		// The people it couldn't listen to are still fine.
		expect(await framesShown(his)).toBeGreaterThan(5);
	} finally {
		bot.kill();
	}
});
