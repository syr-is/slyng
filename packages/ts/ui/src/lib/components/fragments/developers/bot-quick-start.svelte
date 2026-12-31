<script lang="ts">
	import { serverAddress } from '@slyng/app-core/stores/integrations.svelte';
	import CopyBlock from './copy-block.svelte';

	const code = `import { Client } from '@slyng/bot';

const client = new Client({ url: '${serverAddress()}' });

client.on('messageCreate', (m) => {
	if (m.content === '!ping') m.reply('pong');
});

client.login(process.env.SLYNG_TOKEN);`;
</script>

<h1 class="mb-1 text-xl font-semibold">Quick start</h1>
<p class="mb-6 text-sm text-muted-foreground">
	A bot that answers !ping. It runs on your own computer with Node.
</p>
<ol class="space-y-6 text-sm">
	<li class="space-y-2">
		<p>1. In a new folder, install the package.</p>
		<CopyBlock text="npm install @slyng/bot" label="install command" />
	</li>
	<li class="space-y-2">
		<p>
			2. Put a token from the Tokens page in a file called <code>.env</code>. Keep that file to
			yourself and out of git: whoever has the token can act as the bot.
		</p>
		<CopyBlock text="SLYNG_TOKEN=your-token" label="token line" />
	</li>
	<li class="space-y-2">
		<p>3. Save this as <code>bot.mjs</code>.</p>
		<CopyBlock text={code} label="code" />
	</li>
	<li class="space-y-2">
		<p>4. Start it, add the bot to a server and write !ping there.</p>
		<CopyBlock text="node --env-file=.env bot.mjs" label="start command" />
	</li>
</ol>
