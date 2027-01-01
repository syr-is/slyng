import { Client, type VoiceChannel } from '@slyng/bot';
import { Player } from '@slyng/bot/voice';
import { expect, test } from '@playwright/test';
import { picture } from '../lib/call-bot';
import { peopleInCall } from '../lib/call';
import { BOT_MEDIA, BOT_PORT } from '../lib/env';
import { makeServer, signUp } from '../lib/people';

test('a bot gets back into a call and goes on playing when its connection breaks', async ({
	browser
}) => {
	test.setTimeout(120_000);
	const maren = await signUp('Maren');
	const space = await makeServer(maren, [], [{ name: 'Workbench', type: 'voice' }]);
	const username = `player_${crypto.randomUUID().slice(0, 8)}`;
	const { bot, token } = await maren.ok('POST', '/bots', { username, display_name: 'Player' });
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	const hers = await maren.open(browser, space.url('Workbench'));
	await hers.getByRole('button', { name: 'Join voice' }).click();
	await expect(hers.getByText('Encrypted', { exact: true })).toBeVisible();

	const client = new Client({ url: `http://localhost:${BOT_PORT}`, media: BOT_MEDIA });
	const ready = new Promise((done) => client.once('ready', done));
	await client.login(token);
	await ready;
	try {
		const channel = client.channels.cache.get(space.channels.Workbench) as VoiceChannel;
		const call = await channel.join();
		const player = new Player(call);
		await player.play({
			input: ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-f', 'lavfi', '-i', 'sine']
		});
		const watching = () =>
			expect(async () => {
				const seen = await picture(hers);
				expect(seen.bars).toBe(6);
				expect(seen.moving).toBeGreaterThan(0.005);
			}).toPass({ timeout: 20_000 });
		await watching();
		const visit = async () => (await peopleInCall(space.channels.Workbench))[bot.did];
		const first = await visit();
		const code = call.code.join(' ');
		const seen: string[] = [];
		call.on('reconnecting', () => seen.push('reconnecting'));
		call.on('reconnected', () => seen.push('reconnected'));
		// There is no way to break it from outside without a proxy in between.
		const inside = call as unknown as {
			livekit?: { ws: WebSocket; close(reason: string, final: boolean): void };
			_breakOff?(all: boolean): void;
		};

		await test.step('only the line to the server: nobody notices', async () => {
			if (inside._breakOff) inside._breakOff(false);
			else inside.livekit!.ws.close();
			await hers.waitForTimeout(3000);
			await watching();
			expect(await visit()).toBe(first);
			expect(seen).toEqual([]);
		});

		await test.step('all of it: a new visit with the same code', async () => {
			const at = player.position;
			if (inside._breakOff) inside._breakOff(true);
			else inside.livekit!.close('test', false);
			await expect.poll(() => seen).toEqual(['reconnecting', 'reconnected']);
			expect(player.position - at).toBeLessThan(1500);
			await watching();
			expect(await visit()).not.toBe(first);
			await expect.poll(() => call.code.join(' ')).toBe(code);
		});
	} finally {
		client.destroy();
	}
});
