import {
	ButtonBuilder,
	Client,
	CommandBuilder,
	EmbedBuilder,
	FormBuilder,
	RowBuilder,
	type SlyngError
} from '@slyng/bot';
import { expect, test } from '@playwright/test';
import { BOT_PORT } from '../lib/env';
import { makeServer, signUp } from '../lib/people';
import { row, send } from '../lib/ui';

const url = `http://localhost:${BOT_PORT}`;

test('a bot written with @slyng/bot chats, answers commands and is cut off with its token', async ({
	browser
}) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const username = `helper_${crypto.randomUUID().slice(0, 8)}`;
	const { bot, token } = await maren.ok('POST', '/bots', { username, display_name: 'Helper' });
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });

	const client = new Client({ url });
	const problems: SlyngError[] = [];
	client.on('error', (error) => problems.push(error as SlyngError));
	client.on('messageCreate', async (message) => {
		if (message.author.bot || message.content !== '!ping') return;
		await message.reply({
			content: 'Pong!',
			embeds: [new EmbedBuilder().setTitle('Took no time')],
			files: [{ data: Buffer.from('proof'), name: 'proof.txt' }]
		});
		await message.react('👍');
	});
	client.on('interactionCreate', async (interaction) => {
		if (interaction.isCommand() && interaction.commandName === 'order') {
			await interaction.reply({
				content: `${interaction.options.getInteger('cups')} cups?`,
				components: [new RowBuilder(new ButtonBuilder().setCustomId('name').setLabel('Add a name'))]
			});
		} else if (interaction.isButton()) {
			await interaction.showForm(
				new FormBuilder()
					.setCustomId('name')
					.setTitle('Who is it for?')
					.addFields({ customId: 'who', label: 'Name', style: 'short' })
			);
		} else if (interaction.isForm()) {
			await interaction.reply({ content: `For ${interaction.fields.get('who')}`, ephemeral: true });
		}
	});
	const ready = new Promise<void>((done) => client.once('ready', () => done()));
	await client.login(token);
	await ready;
	expect(client.user?.id).toBe(bot.did);
	await client.commands.set([
		new CommandBuilder()
			.setName('order')
			.setDescription('Coffee for everyone')
			.addIntegerOption((o) => o.setName('cups').setDescription('How many').setRequired(true))
	]);

	const page = await teo.open(browser, space.url('lounge'));
	await send(page, '!ping');
	const pong = row(page, 'Pong!');
	await expect(pong).toContainText('Took no time');
	await expect(pong).toContainText('proof.txt');
	await expect(page.locator('[data-message-id]').first()).toContainText('👍');

	await page.getByRole('textbox', { name: /^Message / }).click();
	await page.keyboard.type('/order');
	await expect(page.getByRole('option', { name: /\/order/ })).toBeVisible();
	await page.keyboard.press('Enter');
	await page.getByLabel('cups').fill('3');
	await page.keyboard.press('Enter');
	await row(page, '3 cups?').getByRole('button', { name: 'Add a name' }).click();
	const form = page.getByRole('dialog', { name: 'Who is it for?' });
	await form.getByLabel('Name').fill('Ines');
	await form.getByRole('button', { name: 'Send' }).click();
	await expect(row(page, 'For Ines')).toContainText('Only you can see this');

	// Deleted messages don't take up room in what is fetched.
	const general = client.channels.cache.get(space.channels.lounge);
	for (const text of ['one', 'two', 'three', 'four']) await general!.send(text);
	expect(await general!.purge(2)).toBe(2);
	const left = await general!.messages.fetch({ limit: 2 });
	expect(
		left
			.toArray()
			.map((m) => m.content)
			.sort()
	).toEqual(['one', 'two']);

	// Writing first, which waits as a request until Maren answers.
	const user = await client.users.fetch(maren.did);
	await user.send('Your server is quiet today');
	const [dm] = (await maren.ok('GET', '/users/@me/channels')).filter(
		(c: { state?: string }) => c.state === 'request'
	);
	expect(dm).toBeTruthy();

	const [first] = await maren.ok('GET', `/bots/${bot.did}/tokens`);
	await maren.ok('DELETE', `/bots/${bot.did}/tokens/${first.id}`);
	await expect.poll(() => problems.map((e) => e.code)).toContain('bad_token');
	await client.destroy();
});
