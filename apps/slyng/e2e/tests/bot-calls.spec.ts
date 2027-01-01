import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Client, type VoiceChannel } from '@slyng/bot';
import { expect, test, type Page } from '@playwright/test';
import { picture, tones } from '../lib/call-bot';
import { peopleInCall } from '../lib/call';
import { BOT_MEDIA, BOT_PORT } from '../lib/env';
import { makeServer, signUp } from '../lib/people';

/** Two programmes that can't be confused, as arguments for ffmpeg. */
const programme = (size: string, hertz: number, look = '') => ({
	input: [
		...['-re', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30${look}`],
		...['-re', '-f', 'lavfi', '-i', `sine=frequency=${hertz}`]
	]
});
const ONE = programme('1280x720', 440);
const TWO = programme('960x540', 880, ',hue=h=150');

const shows = (page: Page, width: number, bars: boolean, hertz: number) =>
	expect(async () => {
		const seen = await picture(page);
		expect(seen.width).toBe(width);
		expect(seen.bars === 6).toBe(bars);
		expect(seen.moving).toBeGreaterThan(0.005);
		expect((await tones(page)).some((hz) => Math.abs(hz - hertz) < 15)).toBe(true);
	}).toPass({ timeout: 30_000 });
const showsOne = (page: Page) => shows(page, 1280, true, 440);
const showsTwo = (page: Page) => shows(page, 960, false, 880);

/** The ffmpeg programs of this process: how many encode, and CPU seconds of each so far. */
async function ffmpegs() {
	const { stdout } = await promisify(execFile)('ps', ['-A', '-o', 'pid=,ppid=,time=,command=']);
	const mine = stdout.split('\n').flatMap((line) => {
		const [, pid, parent, time, command] = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line) ?? [];
		if (Number(parent) !== process.pid || !/ffmpeg/.test(command)) return [];
		const seconds = time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
		return [{ pid, seconds, encodes: /-c:v lib/.test(command) }];
	});
	return { encoders: mine.filter((f) => f.encodes).length, mine };
}

/** Processor time in percent of one core over the next seconds. */
async function load(seconds = 10) {
	const before = await ffmpegs();
	const own = process.cpuUsage();
	const at = performance.now();
	await new Promise((done) => setTimeout(done, seconds * 1000));
	const { user, system } = process.cpuUsage(own);
	const past = (performance.now() - at) / 1000;
	const after = await ffmpegs();
	const spent = after.mine.reduce((sum, { pid, seconds }) => {
		return sum + seconds - (before.mine.find((f) => f.pid === pid)?.seconds ?? 0);
	}, 0);
	return {
		encoders: after.encoders,
		ffmpeg: Math.round((spent / past) * 100),
		node: Math.round(((user + system) / 1e6 / past) * 100)
	};
}

// Otherwise these people stay in their calls for as long as the browser runs.
test.afterEach(async ({ browser }) => {
	await Promise.all(browser.contexts().map((context) => context.close()));
});

const join = async (page: Page) => {
	await page.getByRole('button', { name: 'Join voice' }).click();
	await expect(page.getByText('Encrypted', { exact: true })).toBeVisible();
};

test('a bot is in several calls, with the same in some and something else in others', async ({
	browser
}, info) => {
	test.setTimeout(300_000);
	const [maren, teo, ines] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Ines')]);
	const names = ['Workbench', 'Garden', 'Kitchen', 'Attic', 'Cellar'];
	const space = await makeServer(
		maren,
		[teo, ines],
		names.map((name) => ({ name, type: 'voice' as const }))
	);
	const username = `telly_${crypto.randomUUID().slice(0, 8)}`;
	const { bot, token } = await maren.ok('POST', '/bots', { username, display_name: 'Telly' });
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });

	const client = new Client({ url: `http://localhost:${BOT_PORT}`, media: BOT_MEDIA });
	const problems: unknown[] = [];
	client.on('error', (error) => problems.push(error));
	const ready = new Promise((done) => client.once('ready', done));
	await client.login(token);
	await ready;
	const channel = (name: string) => client.channels.cache.get(space.channels[name]) as VoiceChannel;
	const isIn = async (name: string) => bot.did in (await peopleInCall(space.channels[name]));
	const [one, two] = [await client.createBroadcast(), await client.createBroadcast()];

	try {
		const hers = await maren.open(browser, space.url('Workbench'));
		const his = await teo.open(browser, space.url('Garden'));
		const theirs = await ines.open(browser, space.url('Kitchen'));
		for (const page of [hers, his, theirs]) await join(page);

		const workbench = await channel('Workbench').join();
		const share = (name: string) =>
			client.setVoiceState({ channelId: space.channels[name], hasScreen: true });
		one.attach(workbench);
		share('Workbench');
		await one.play(ONE);
		await showsOne(hers);
		const alone = await load();

		const garden = await channel('Garden').join();
		one.attach(garden);
		share('Garden');
		const attic = await channel('Attic').join();
		one.attach(attic);
		await showsOne(his);
		const shared = await load();
		info.annotations.push({
			type: 'load',
			description: JSON.stringify({ 'one call': alone, 'three calls': shared })
		});
		console.log('load in % of a core', JSON.stringify({ alone, shared }));
		expect(alone.encoders).toBe(1);
		expect(shared.encoders).toBe(1);

		const kitchen = await channel('Kitchen').join();
		two.attach(kitchen);
		share('Kitchen');
		await two.play(TWO);
		await Promise.all([showsOne(hers), showsOne(his), showsTwo(theirs)]);
		expect((await ffmpegs()).encoders).toBe(2);

		await test.step('it is listed in each, also after a reload', async () => {
			expect([...client.calls.keys()].sort()).toEqual(
				['Workbench', 'Garden', 'Attic', 'Kitchen'].map((name) => space.channels[name]).sort()
			);
			await expect.poll(() => client.voiceStatesOf(bot.did).length).toBe(4);
			const visitor = await teo.open(browser, '/channels/@me');
			await visitor.goto(space.url('Cellar'));
			for (const page of [hers, visitor]) {
				const listed = page.locator('[data-voice-channel-users]').getByText('Telly');
				await expect(listed).toHaveCount(4);
			}
			await visitor.context().close();
		});

		await test.step('one more than the site allows is refused', async () => {
			await expect(channel('Cellar').join()).rejects.toMatchObject({ code: 'too_many_calls' });
			expect(await isIn('Cellar')).toBe(false);
			expect(client.calls.size).toBe(4);
		});

		await test.step('a pause in one call, and going on with the others', async () => {
			garden.pause();
			await expect.poll(async () => (await picture(his)).moving).toBe(0);
			await showsOne(hers);
			garden.resume();
			await showsOne(his);
		});

		await test.step('a pause of the broadcast is for all its calls', async () => {
			one.pause();
			for (const page of [hers, his]) {
				await expect.poll(async () => (await picture(page)).moving).toBe(0);
			}
			await showsTwo(theirs);
			one.resume();
			await Promise.all([showsOne(hers), showsOne(his)]);
		});

		await test.step('another broadcast for one call', async () => {
			two.attach(garden);
			await showsTwo(his);
			await Promise.all([showsOne(hers), showsTwo(theirs)]);
		});

		await test.step('leaving one call', async () => {
			garden.leave();
			await expect.poll(() => isIn('Garden')).toBe(false);
			await Promise.all([showsOne(hers), showsTwo(theirs)]);
			const listed = hers.locator('[data-voice-channel-users]').getByText('Telly');
			await expect(listed).toHaveCount(3);
			await expect.poll(() => client.voiceStatesOf(bot.did).length).toBe(3);
		});

		await test.step('deleting a channel ends that call only', async () => {
			await maren.ok('DELETE', `/channels/${space.channels.Attic}`);
			await expect.poll(() => attic.isClosed, { timeout: 20_000 }).toBe(true);
			await Promise.all([showsOne(hers), showsTwo(theirs)]);
		});

		await test.step('joining again takes the place of the earlier call', async () => {
			const again = await channel('Workbench').join();
			await expect.poll(() => workbench.isClosed).toBe(true);
			expect(client.calls.get(space.channels.Workbench)).toBe(again);
			expect(one.calls).toEqual([]);
			one.attach(again);
			share('Workbench');
			await showsOne(hers);
			expect(await isIn('Workbench')).toBe(true);
		});

		await test.step('without the bot, all its calls are over', async () => {
			client.destroy();
			for (const name of ['Workbench', 'Kitchen']) await expect.poll(() => isIn(name)).toBe(false);
			await expect(hers.locator('[data-voice-channel-users]').getByText('Telly')).toHaveCount(0);
		});
		expect(problems).toEqual([]);
	} finally {
		await Promise.all([one.stop(), two.stop()]);
		client.destroy();
	}
});

test('a person who joins a second call leaves the first', async ({ browser }) => {
	test.setTimeout(90_000);
	const maren = await signUp('Maren');
	const space = await makeServer(
		maren,
		[],
		[
			{ name: 'Workbench', type: 'voice' },
			{ name: 'Garden', type: 'voice' }
		]
	);
	const inCall = async (name: string) => maren.did in (await peopleInCall(space.channels[name]));
	const listed = (page: Page) => page.locator('[data-voice-channel-users]').getByText('Maren');

	const page = await maren.open(browser, space.url('Workbench'));
	await join(page);
	await expect.poll(() => inCall('Workbench')).toBe(true);

	// In the same window, and then in another.
	await page.goto(space.url('Garden'));
	await join(page);
	await expect.poll(() => inCall('Garden')).toBe(true);
	await expect.poll(() => inCall('Workbench')).toBe(false);
	await expect(listed(page)).toHaveCount(1);

	const second = await maren.open(browser, space.url('Workbench'));
	await join(second);
	await expect.poll(() => inCall('Workbench')).toBe(true);
	await expect.poll(() => inCall('Garden')).toBe(false);
	// The first window has hung up, without ending the call in the second.
	await expect(page.getByTitle('Disconnect')).toHaveCount(0);
	await second.waitForTimeout(1000);
	expect(await inCall('Workbench')).toBe(true);
	await expect(listed(second)).toHaveCount(1);
});
