import { Client, type VoiceChannel } from '@slyng/bot';
import { Player } from '@slyng/bot/voice';
import { expect, test } from '@playwright/test';
import { Permissions } from '@slyng/types';
import { peopleInCall } from '../lib/call';
import { BOT_MEDIA, BOT_PORT } from '../lib/env';
import { makeServer, signUp, type Person, type Space } from '../lib/people';

const waysOut: [
	string,
	reason: RegExp,
	(owner: Person, space: Space, did: string) => Promise<unknown>
][] = [
	[
		'may not connect anymore',
		// LiveKit hangs up with or without saying why, and then we ask for a token.
		/removed from the call|You cannot join this call/,
		(owner, space, did) =>
			owner.ok('PUT', `/servers/${space.id}/overrides`, {
				scope_type: 'channel',
				scope_id: space.channels.Workbench,
				target_type: 'user',
				target_id: did,
				allow: '0',
				deny: Permissions.CONNECT.toString()
			})
	],
	[
		'had its token revoked',
		/the bot disconnected/,
		async (owner, _, did) => {
			const [{ id }] = await owner.ok('GET', `/bots/${did}/tokens`);
			await owner.ok('DELETE', `/bots/${did}/tokens/${id}`);
		}
	]
];

for (const [what, reason, happens] of waysOut) {
	test(`a bot that ${what} is out of the call and stays out`, async ({ browser }) => {
		const maren = await signUp('Maren');
		const space = await makeServer(maren, [], [{ name: 'Workbench', type: 'voice' }]);
		const username = `player_${crypto.randomUUID().slice(0, 8)}`;
		const { bot, token } = await maren.ok('POST', '/bots', { username, display_name: 'Player' });
		await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });

		const hers = await maren.open(browser, space.url('Workbench'));
		await hers.getByRole('button', { name: 'Join voice' }).click();
		await expect(hers.getByText('Encrypted', { exact: true })).toBeVisible();

		const client = new Client({ url: `http://localhost:${BOT_PORT}`, media: BOT_MEDIA });
		client.on('error', () => {});
		const ready = new Promise((done) => client.once('ready', done));
		await client.login(token);
		await ready;
		try {
			const channel = client.channels.cache.get(space.channels.Workbench) as VoiceChannel;
			const call = await channel.join();
			const player = new Player(call);
			await player.play({
				input: [
					...['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30'],
					...['-f', 'lavfi', '-i', 'sine']
				]
			});
			const people = await peopleInCall(space.channels.Workbench);
			expect(Object.keys(people).sort()).toEqual([maren.did, bot.did].sort());

			const closed = new Promise<string>((done) => call.once('closed', done));
			await happens(maren, space, bot.did);
			expect(await closed).toMatch(reason);
			expect(player.state).toBe('idle');
			// Long enough to come back, if it tried. She is still on the same visit.
			for (let i = 0; i < 10; i++) {
				expect(await peopleInCall(space.channels.Workbench)).toEqual({
					[maren.did]: people[maren.did]
				});
				await hers.waitForTimeout(500);
			}
			await expect(channel.join()).rejects.toThrow();
			await expect(hers.getByText('Encrypted', { exact: true })).toBeVisible();
		} finally {
			client.destroy();
		}
	});
}
