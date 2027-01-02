import { expect, test, type Page } from '@playwright/test';
import {
	WsOp,
	type Interaction,
	type InteractionMessageBody,
	type InteractionResponse
} from '@slyng/types';
import { API_URL } from '../lib/env';
import { makeServer, signUp, type Person } from '../lib/people';
import { row, send } from '../lib/ui';

type Answer = (interaction: Interaction, bot: Bot) => InteractionResponse | null;

/** A bot as somebody would write one with nothing but HTTP and a WebSocket. */
class Bot {
	readonly got: Interaction[] = [];
	private constructor(
		readonly did: string,
		private readonly token: string,
		private readonly ws: WebSocket
	) {}

	static async start(
		owner: Person,
		serverId: string,
		answer: Answer,
		display_name = 'Radio'
	): Promise<Bot> {
		const username = `radio_${crypto.randomUUID().slice(0, 8)}`;
		const { bot, token } = await owner.ok('POST', '/bots', { username, display_name });
		await owner.ok('POST', `/servers/${serverId}/bots`, { did: bot.did });
		const ws = new WebSocket(`${API_URL.replace('http', 'ws')}/ws`);
		const self = new Bot(bot.did, token, ws);
		await new Promise<void>((ready, failed) => {
			ws.onerror = () => failed(new Error('the bot could not connect'));
			ws.onopen = () =>
				ws.send(
					JSON.stringify({ event: 'message', data: { op: 1, d: { token: `Bot ${token}` } } })
				);
			ws.onmessage = ({ data }) => {
				const { op, d } = JSON.parse(String(data));
				if (op === WsOp.READY) ready();
				if (op !== WsOp.INTERACTION_CREATE) return;
				self.got.push(d);
				const response = answer(d, self);
				if (response) void self.call('POST', `/interactions/${d.id}/respond`, response);
			};
		});
		return self;
	}

	async call(method: string, path: string, body?: unknown) {
		const res = await fetch(`${API_URL}/api${path}`, {
			method,
			headers: { authorization: `Bot ${this.token}`, 'content-type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body)
		});
		expect(res.status, `${method} ${path}`).toBeLessThan(300);
		return res.json().catch(() => null);
	}

	stop() {
		this.ws.close();
	}
}

const say = (body: InteractionMessageBody, ephemeral = false): InteractionResponse => ({
	type: 'message',
	body,
	ephemeral
});
const type = async (page: Page, text: string) => {
	await page.getByRole('textbox', { name: /^Message / }).click();
	await page.keyboard.type(text);
};

test('a command is picked, filled in and answered, and its buttons work', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const bot = await Bot.start(maren, space.id, (i) => {
		if (i.type === 'autocomplete') {
			return { type: 'choices', choices: [{ name: 'Night Ferry', value: 'track-7' }] };
		}
		if (i.type === 'command') {
			return say({
				embeds: [
					{
						title: 'Night Ferry',
						color: '#0d9488',
						fields: [{ name: 'Volume', value: '60', inline: true }]
					}
				],
				components: [
					{
						components: [
							{
								type: 'button',
								custom_id: 'skip',
								label: 'Skip',
								style: 'primary',
								disabled: false
							}
						]
					},
					{
						components: [
							{
								type: 'select',
								custom_id: 'moods',
								placeholder: 'Moods',
								min_values: 1,
								max_values: 2,
								disabled: false,
								options: ['Calm', 'Loud', 'Odd'].map((label) => ({
									label,
									value: label.toLowerCase(),
									selected: false
								}))
							}
						]
					}
				]
			});
		}
		if (i.custom_id === 'moods') return { type: 'defer_update' };
		return { type: 'update', body: { content: 'Skipped', embeds: [], components: [] } };
	});
	const page = await teo.open(browser, space.url('lounge'));
	await expect(page.getByRole('textbox', { name: /^Message / })).toBeVisible();

	// The picker keeps up with a bot that sets its commands while the page is open.
	await bot.call('PUT', `/servers/${space.id}/commands`, {
		commands: [
			{
				name: 'music',
				description: 'Music',
				options: [
					{
						type: 'subcommand',
						name: 'play',
						description: 'Play a song',
						options: [
							{ type: 'integer', name: 'volume', description: 'How loud', min: 1, max: 100 },
							{
								type: 'string',
								name: 'song',
								description: 'What to play',
								required: true,
								autocomplete: true
							}
						]
					}
				]
			}
		]
	});
	await type(page, '/pl');
	await expect(page.getByRole('option', { name: /\/music play/ })).toBeVisible();
	await page.keyboard.press('Enter');
	await page.keyboard.type('nig');
	await page.getByRole('option', { name: 'Night Ferry' }).click();
	await page.getByRole('button', { name: /Add volume/ }).click();
	await page.keyboard.type('600');
	await page.keyboard.press('Enter');
	await expect(page.getByText('Enter 100 or less')).toBeVisible();
	await page.getByLabel(/^volume/).fill('60');
	await page.keyboard.press('Enter');

	const answer = row(page, 'Night Ferry');
	await expect(answer).toContainText('Teo used /music play');
	await expect(answer).toContainText('Volume');
	expect(bot.got.find((i) => i.type === 'command')).toMatchObject({
		command_name: 'music',
		subcommand: 'play',
		user_id: teo.did,
		options: expect.arrayContaining([
			{ name: 'song', value: 'track-7' },
			{ name: 'volume', value: 60 }
		])
	});

	await answer.getByRole('button', { name: 'Moods' }).click();
	await page.getByRole('option', { name: 'Calm' }).click();
	await page.getByRole('option', { name: 'Odd' }).click();
	await page.keyboard.press('Escape');
	await answer.getByRole('button', { name: 'Send' }).click();
	await expect.poll(() => bot.got.at(-1)?.values).toEqual(['calm', 'odd']);

	await answer.getByRole('button', { name: 'Skip' }).click();
	await expect(row(page, 'Skipped')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Skip' })).toHaveCount(0);

	// Not a command, so an ordinary message.
	await send(page, '/shrug oh well');
	await expect(row(page, '/shrug oh well')).toBeVisible();
	bot.stop();
});

test('private replies and forms are for one person', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const bot = await Bot.start(maren, space.id, (i) => {
		if (i.type === 'command') {
			return {
				type: 'form',
				form: {
					custom_id: 'report',
					title: 'Report something',
					fields: [
						{
							custom_id: 'what.happened',
							label: 'What happened?',
							style: 'paragraph',
							required: true,
							min_length: 10
						}
					]
				}
			};
		}
		return say({ content: 'The moderators have it now' }, true);
	});
	await bot.call('PUT', '/commands', {
		commands: [{ name: 'report', description: 'Tell the moderators' }]
	});
	const theirs = await maren.open(browser, space.url('lounge'));
	const page = await teo.open(browser, space.url('lounge'));
	await type(page, '/report');
	await expect(page.getByRole('option', { name: /\/report/ })).toBeVisible();
	await page.keyboard.press('Enter');
	await page.getByRole('button', { name: 'Send', exact: true }).click();

	const dialog = page.getByRole('dialog', { name: 'Report something' });
	await expect(dialog).toContainText('Radio');
	await expect(dialog).toContainText('Never enter passwords');
	await dialog.getByLabel('What happened?').fill('Too short');
	await dialog.getByRole('button', { name: 'Send' }).click();
	await expect(dialog).toContainText('Use at least 10 characters');
	await dialog.getByLabel('What happened?').fill('The same advert all day');
	await dialog.getByRole('button', { name: 'Send' }).click();
	await expect(dialog).toBeHidden();
	expect(bot.got.at(-1)?.fields).toEqual({ 'what.happened': 'The same advert all day' });

	const reply = row(page, 'The moderators have it now');
	await expect(reply).toContainText('Only you can see this');
	await send(page, 'Thanks');
	await expect(row(theirs, 'Thanks')).toBeVisible();
	await expect(theirs.getByText('The moderators have it now')).toHaveCount(0);
	const stored = await teo.ok('GET', `/channels/${space.channels.lounge}/messages`);
	expect(stored.map((m: { content: string }) => m.content)).toEqual(['Thanks']);

	await page.reload();
	await expect(row(page, 'Thanks')).toBeVisible();
	await expect(reply).toHaveCount(0);
	bot.stop();
});

test('a bot that says nothing leaves the command to try again', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	let awake = false;
	const bot = await Bot.start(maren, space.id, (i, self) => {
		if (!awake) return null;
		setTimeout(() => {
			void self.call('PATCH', `/interactions/${i.id}/messages/@original`, {
				body: { content: 'Good morning' }
			});
		}, 1000);
		return { type: 'defer', ephemeral: false };
	});
	await bot.call('PUT', '/commands', {
		commands: [
			{
				name: 'wake',
				description: 'Wake the radio',
				options: [{ type: 'string', name: 'reason', description: 'Why', required: true }]
			}
		]
	});
	const page = await teo.open(browser, space.url('lounge'));
	await type(page, '/wake up please');
	await expect(page.getByRole('option', { name: /\/wake/ })).toBeVisible();
	await page.keyboard.press('Enter');
	await expect(page.getByLabel('reason')).toHaveValue('up please');
	await page.keyboard.press('Enter');
	await expect(page.getByText("The bot didn't respond")).toBeVisible();
	await expect(page.getByLabel('reason')).toHaveValue('up please');

	awake = true;
	await page.getByRole('button', { name: 'Try again' }).click();
	await expect(page.getByText('Radio is working on /wake')).toBeVisible();
	await expect(row(page, 'Good morning')).toContainText('Teo used /wake');
	await expect(page.getByText('Radio is working on /wake')).toBeHidden();
	bot.stop();
});

test('with two bots, people choose whose commands they see', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const page = await teo.open(browser, space.url('lounge'));
	const box = page.getByRole('textbox', { name: /^Message / });
	const options = page.getByRole('option');
	const bots = page.getByRole('group', { name: 'Bots' });

	await type(page, '/');
	await expect(page.getByText('No bot here has commands yet', { exact: true })).toBeVisible();
	await page.keyboard.type('shrug');
	await page.keyboard.press('Enter');
	await expect(row(page, '/shrug')).toBeVisible();

	const radio = await Bot.start(maren, space.id, () => say({ content: 'Now playing' }));
	await radio.call('PUT', '/commands', {
		commands: [
			{ name: 'play', description: 'Play a song' },
			{ name: 'stop', description: 'Stop the music' }
		]
	});
	await type(page, '/');
	await expect(options).toHaveCount(2);
	await expect(bots).toHaveCount(0);

	const games = await Bot.start(maren, space.id, () => say({ content: 'Your move' }), 'Games');
	await games.call('PUT', '/commands', {
		commands: [
			{ name: 'chess', description: 'Start a game' },
			{ name: 'play', description: 'Play a round' }
		]
	});
	await expect(options).toHaveCount(4);
	await expect(options.filter({ hasText: '/play' }).filter({ hasText: 'Games' })).toHaveCount(1);
	await expect(options.filter({ hasText: '/play' }).filter({ hasText: 'Radio' })).toHaveCount(1);

	// Games, then Radio, by name.
	await page.keyboard.press('Alt+ArrowDown');
	await page.keyboard.press('Alt+ArrowDown');
	await expect(bots.getByRole('button', { name: 'Radio, 2 commands' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(options).toHaveCount(2);
	await page.keyboard.type('chess');
	await expect(page.getByText('Radio has no command by that name', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Switch to Games' }).click();
	await expect(options).toHaveText([/\/chess/]);
	await expect(box).toBeFocused();

	await box.fill('/stop');
	await bots.getByRole('button', { name: /^All bots/ }).click();
	await page.keyboard.press('Enter');
	await page.getByRole('button', { name: 'Send', exact: true }).click();
	await expect(row(page, 'Now playing')).toBeVisible();

	// Used once, so it comes before the others.
	await type(page, '/');
	await expect(options.first()).toContainText('/stop');
	await page.keyboard.press('Escape');
	await expect(options).toHaveCount(0);

	// On a phone the pictures are above the list.
	await box.fill('');
	await page.setViewportSize({ width: 390, height: 844 });
	await type(page, '/');
	await expect(bots).toBeInViewport({ ratio: 1 });
	const pictures = await bots.boundingBox();
	const list = await page.getByRole('listbox').boundingBox();
	expect(pictures!.y + pictures!.height).toBeLessThanOrEqual(list!.y);

	await page.keyboard.type('zzz');
	await expect(page.getByText('No command by that name', { exact: true })).toBeVisible();
	await page.keyboard.press('Enter');
	await expect(row(page, '/zzz')).toBeVisible();
	radio.stop();
	games.stop();
});
