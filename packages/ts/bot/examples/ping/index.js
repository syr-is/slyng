import { ButtonBuilder, Client, CommandBuilder, RowBuilder } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL ?? 'https://app.slyng.gg' });

const again = new RowBuilder(new ButtonBuilder().setCustomId('again').setLabel('Again'));
const pong = (interaction) => ({
	content: `Pong! That took ${Math.max(0, Date.now() - interaction.createdAt)} ms.`,
	components: [again]
});

client.on('ready', async () => {
	await client.commands.set([
		new CommandBuilder().setName('ping').setDescription('Check whether the bot is awake')
	]);
	console.log(`${client.user.name} is ready, in ${client.servers.cache.size} servers`);
});

client.on('interactionCreate', async (interaction) => {
	if (interaction.isCommand() && interaction.commandName === 'ping') {
		await interaction.reply(pong(interaction));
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
