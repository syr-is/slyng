import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { picture, tones } from '../lib/call-bot';
import { peopleInCall } from '../lib/call';
import { BOT_MEDIA, BOT_PORT } from '../lib/env';
import { makeServer, signUp } from '../lib/people';
import { startStation } from '../lib/station';
import { row } from '../lib/ui';

const example = fileURLToPath(new URL('../../../../examples/iptv-bot', import.meta.url));

/** The example as someone would run it, with a list of 40 channels. */
function startExample(dir: string, token: string, station: string) {
	// In here it finds the @slyng/bot of this repository.
	mkdirSync(dir, { recursive: true });
	// Not its package.json, which would make pnpm take it for a package here.
	for (const file of ['index.js', 'channels.js']) {
		copyFileSync(join(example, file), join(dir, file));
	}
	if (BOT_MEDIA === 'native') {
		const code = readFileSync(join(dir, 'index.js'), 'utf8')
			.replace('import { Broadcast }', 'import { createBroadcast }')
			.replace('new Broadcast()', 'createBroadcast({ media: "native" })')
			.replace('{ url: SLYNG_URL }', '{ url: SLYNG_URL, media: "native" }');
		writeFileSync(join(dir, 'index.js'), code);
	}
	const list = ['#EXTM3U'];
	for (let i = 1; i <= 38; i++) {
		list.push(`#EXTINF:-1 group-title="Closed",Channel ${i}`, 'http://127.0.0.1:9/nothing.m3u8');
	}
	list.push('#EXTINF:-1 group-title="Open",Workshop Télé', station);
	list.push('#EXTINF:-1 group-title="Open",Garden Hour', station);
	writeFileSync(join(dir, 'channels.m3u'), list.join('\n'));
	const env = {
		...process.env,
		SLYNG_TOKEN: token,
		SLYNG_URL: `http://localhost:${BOT_PORT}`,
		PLAYLIST: 'channels.m3u',
		ALLOW_LOCAL: '1',
		BITRATE: '1500000'
	};
	const child = spawn(process.execPath, ['index.js'], { cwd: dir, env });
	let output = '';
	for (const stream of [child.stdout, child.stderr]) {
		stream.setEncoding('utf8').on('data', (text: string) => (output += text));
	}
	const exited = new Promise<number | null>((done) => child.on('close', done));
	return {
		get output() {
			return output;
		},
		stop() {
			child.kill('SIGTERM');
			return exited;
		}
	};
}

const type = async (page: Page, text: string) => {
	await page.getByRole('textbox', { name: /^Message / }).click();
	await page.keyboard.type(text);
};
/** How loud the station's tone is, in decibels. */
const loudness = (page: Page) =>
	page.evaluate(async () => {
		const context = new AudioContext();
		await context.resume();
		const analyser = context.createAnalyser();
		[analyser.fftSize, analyser.smoothingTimeConstant] = [8192, 0];
		for (const el of document.querySelectorAll('audio')) {
			if (el.srcObject) {
				context.createMediaStreamSource(el.srcObject as MediaStream).connect(analyser);
			}
		}
		await new Promise((r) => setTimeout(r, 500));
		const levels = new Float32Array(analyser.frequencyBinCount);
		analyser.getFloatFrequencyData(levels);
		await context.close();
		return levels[Math.round((440 * analyser.fftSize) / context.sampleRate)];
	});

test('the IPTV example plays channels for the people in a call', async ({ browser }, info) => {
	test.setTimeout(240_000);
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(
		maren,
		[teo],
		[{ name: 'lounge' }, { name: 'Workbench', type: 'voice' }]
	);
	const username = `iptv_${crypto.randomUUID().slice(0, 8)}`;
	const { bot, token } = await maren.ok('POST', '/bots', { username, display_name: 'Telly' });
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	const station = await startStation();
	const telly = startExample(info.outputPath('iptv-bot'), token, station.url);
	const inCall = async () => bot.did in (await peopleInCall(space.channels.Workbench));

	try {
		await expect.poll(() => telly.output, { timeout: 20_000 }).toContain('Here as Telly');
		expect(telly.output).toContain('40 channels');

		// She watches in one tab of the call, and writes from another.
		const hers = await maren.open(browser, space.url('Workbench'));
		const chat = await maren.open(browser, space.url('lounge'));
		const his = await teo.open(browser, space.url('lounge'));
		const watching = async (page: Page) => {
			await expect(async () => {
				const seen = await picture(page);
				expect(seen.width).toBe(1280);
				expect(seen.bars).toBe(6);
				expect(seen.moving).toBeGreaterThan(0.005);
			}).toPass({ timeout: 30_000 });
		};

		await test.step('only for people in a call', async () => {
			await type(his, '/play');
			await expect(his.getByRole('option', { name: /\/play/ })).toBeVisible();
			await his.keyboard.press('Enter');
			await his.keyboard.type('tele');
			await his.getByRole('option', { name: 'Workshop Télé' }).click();
			await his.keyboard.press('Enter');
			await expect(his.getByText('Join a voice channel first.')).toBeVisible();
			expect(await inCall()).toBe(false);
		});

		await hers.getByRole('button', { name: 'Join voice' }).click();
		await expect(hers.getByText('Encrypted', { exact: true })).toBeVisible();

		await test.step('/play', async () => {
			await type(chat, '/play');
			await expect(chat.getByRole('option', { name: /\/play/ })).toBeVisible();
			await chat.keyboard.press('Enter');
			await chat.keyboard.type('tele');
			await chat.getByRole('option', { name: 'Workshop Télé' }).click();
			await chat.keyboard.press('Enter');
			await expect(row(chat, 'Workshop Télé')).toContainText('Playing in Workbench', {
				timeout: 30_000
			});
			await watching(hers);
			await expect(async () => {
				expect((await tones(hers)).some((hz) => Math.abs(hz - 440) < 15)).toBe(true);
			}).toPass({ timeout: 20_000 });
			await hers.screenshot({ path: info.outputPath('watching.png') });
			await chat.screenshot({ path: info.outputPath('controls.png') });
		});

		const controls = row(chat, 'Workshop Télé');
		await test.step('someone outside the call has no say', async () => {
			await row(his, 'Workshop Télé').getByRole('button', { name: 'Pause' }).click();
			await expect(his.getByText('Only people in the call can do that.')).toBeVisible();
			await watching(hers);
		});

		await test.step('pause and go on', async () => {
			await controls.getByRole('button', { name: 'Pause' }).click();
			await expect(controls).toContainText('Paused in Workbench');
			await expect.poll(async () => (await picture(hers)).moving).toBe(0);
			await controls.getByRole('button', { name: 'Resume' }).click();
			await expect(controls).toContainText('Playing in Workbench');
			await watching(hers);
		});

		await test.step('volume', async () => {
			await expect.poll(() => loudness(hers), { timeout: 15_000 }).toBeGreaterThan(-40);
			const before = await loudness(hers);
			await type(chat, '/volume');
			await expect(chat.getByRole('option', { name: /\/volume/ })).toBeVisible();
			await chat.keyboard.press('Enter');
			await chat.getByLabel(/^percent/).fill('10');
			await chat.keyboard.press('Enter');
			await expect(row(chat, 'volume 10%')).toBeVisible();
			// A tenth is 20 decibels less.
			await expect
				.poll(async () => Math.abs((await loudness(hers)) - (before - 20)))
				.toBeLessThan(4);
		});

		await test.step('/stop', async () => {
			await type(chat, '/stop');
			await expect(chat.getByRole('option', { name: /\/stop/ })).toBeVisible();
			// Once to pick it, once to send it.
			await chat.keyboard.press('Enter');
			await chat.keyboard.press('Enter');
			await expect(row(chat, 'Stopped.')).toBeVisible();
			await expect.poll(inCall).toBe(false);
			await expect.poll(async () => (await picture(hers)).width).toBeLessThan(1280);
		});

		await test.step('the menu, on its second page', async () => {
			await type(chat, '/channels');
			await expect(chat.getByRole('option', { name: /\/channels/ })).toBeVisible();
			await chat.keyboard.press('Enter');
			await chat.keyboard.press('Enter');
			const list = row(chat, '40 channels, page');
			await expect(list).toContainText('page 1 of 2');
			await list.getByRole('button', { name: 'More' }).click();
			await expect(list).toContainText('page 2 of 2');
			await list.getByRole('button', { name: 'Pick a channel' }).click();
			await chat.getByRole('option', { name: /Garden Hour/ }).click();
			await expect(row(chat, 'Garden Hour')).toContainText('Playing in Workbench', {
				timeout: 30_000
			});
			await watching(hers);
		});

		await test.step('it leaves after the last person', async () => {
			await hers.getByTitle('Disconnect').click();
			await hers.waitForTimeout(10_000);
			expect(await inCall()).toBe(true);
			await expect.poll(inCall, { timeout: 30_000 }).toBe(false);
		});
		expect(await telly.stop()).toBe(0);
	} finally {
		await info.attach('bot output', { body: telly.output });
		void telly.stop();
		station.stop();
	}
});
