import { readFileSync, writeFileSync } from 'node:fs';
import { ButtonBuilder, Client, CommandBuilder, GrantError, RowBuilder } from '@slyng/bot';

// Without a key the bot can't ask anyone, so there is no /say. `npm run key` makes one.
const key = process.env.SLYNG_KEY || undefined;
const client = new Client({ url: process.env.SLYNG_URL ?? 'https://app.slyng.gg', key });

const again = new RowBuilder(new ButtonBuilder().setCustomId('again').setLabel('Again'));
const pong = (interaction) => ({
	content: `Pong! That took ${Math.max(0, Date.now() - interaction.createdAt)} ms.`,
	components: [again]
});

const say = new CommandBuilder()
	.setName('say')
	.setDescription('Let the bot write something as you')
	.addStringOption((o) => o.setName('text').setDescription('What to write').setRequired(true));

/** What people allowed. Whoever can read this file and the token can write as them. */
const FILE = 'grants.json';
const grants = new Map();
try {
	for (const grant of JSON.parse(readFileSync(FILE, 'utf8'))) grants.set(grant.did, grant);
} catch (error) {
	if (error.code !== 'ENOENT') throw error;
}
const save = () =>
	writeFileSync(FILE, JSON.stringify([...grants.values()], null, '\t'), { mode: 0o600 });
function forget(id) {
	for (const grant of grants.values()) if (grant.id === id) grants.delete(grant.did);
	save();
}
client.on('grantEnded', ({ grantId }) => forget(grantId));

async function sayFor(interaction) {
	await interaction.deferReply({ ephemeral: true });
	const text = interaction.options.getString('text');
	const { user, channel } = interaction;
	try {
		if (!grants.has(user.id)) {
			const request = await client.requestGrant({
				person: user,
				abilities: [{ id: 'messages.send', why: 'To write what you give to /say', required: true }]
			});
			await interaction.editReply({
				content: 'You have to allow this first.',
				components: [new RowBuilder(request.button())]
			});
			const { grant } = await request.answer();
			grants.set(user.id, grant);
			save();
		}
		await client.as(grants.get(user.id)).channels.send(channel, text);
		await interaction.editReply({ content: 'Done.', components: [] });
	} catch (error) {
		// It ended while the bot was away.
		if (['grant_revoked', 'grant_expired', 'grant_not_found'].includes(error.grantCode)) {
			forget(grants.get(user.id)?.id);
		}
		const isNo = error instanceof GrantError || error.code === 'timeout';
		if (!isNo) console.error(error.message);
		await interaction.editReply({
			content: isNo ? error.message : "That didn't work.",
			components: []
		});
	}
}

client.on('ready', async () => {
	await client.commands.set([
		new CommandBuilder().setName('ping').setDescription('Check whether the bot is awake'),
		...(key ? [say] : [])
	]);
	console.log(`${client.user.name} is ready, in ${client.servers.cache.size} servers`);
});

client.on('interactionCreate', async (interaction) => {
	if (interaction.isCommand() && interaction.commandName === 'ping') {
		await interaction.reply(pong(interaction));
	} else if (interaction.isCommand() && interaction.commandName === 'say') {
		await sayFor(interaction);
	} else if (interaction.isButton() && interaction.customId === 'again') {
		await interaction.update(pong(interaction));
	}
});

client.on('error', (error) => {
	console.error(error.message);
	if (!client.isReady()) process.exitCode = 1;
});

process.on('SIGINT', () => client.destroy());

try {
	await client.login(process.env.SLYNG_TOKEN);
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
