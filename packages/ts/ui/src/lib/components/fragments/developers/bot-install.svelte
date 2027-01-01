<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import { botInstallLink, updateBot } from '@slyng/app-core/stores/integrations.svelte';
	import type { BotView, UpdateBot } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import CopyBlock from './copy-block.svelte';
	import PermissionSwitches from './permission-switches.svelte';
	import SwitchRow from './switch-row.svelte';

	const { bot }: { bot: BotView } = $props();
	const saved = $derived(bot.install_permissions);
	// Starts over only when the saved ones change.
	let asked = $derived(BigInt(saved));
	let busy = $state(false);

	const listable = $derived(bot.is_public && !!bot.description && !bot.list_blocked);
	const listHint = $derived(
		bot.list_blocked
			? 'An admin of this site took it off the list.'
			: !bot.is_public
				? 'Only public bots can be there.'
				: !bot.description
					? 'Give it a description first, on the profile page.'
					: 'Everyone here can find it, with your name and how many servers it is in.'
	);

	async function save(change: UpdateBot) {
		busy = true;
		try {
			await updateBot(bot.did, change);
			toast.success('Saved');
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't save that");
		}
		busy = false;
	}
</script>

<h1 class="mb-4 text-xl font-semibold">Install</h1>
<div class="mb-4 rounded-lg border border-border bg-card px-3">
	<SwitchRow
		label="Public"
		hint={bot.is_public
			? 'Anyone with the link can add it to a server they manage.'
			: 'Only you can add it to a server.'}
		checked={bot.is_public}
		disabled={busy}
		onChange={(is_public) => save({ is_public })}
	/>
	<SwitchRow
		label="On the list of public bots"
		hint={listHint}
		checked={bot.listed}
		disabled={busy || (!bot.listed && !listable)}
		onChange={(listed) => save({ listed })}
	/>
</div>
<h2 class="mb-2 text-sm font-medium">Install link</h2>
<CopyBlock text={botInstallLink(bot.did)} label="install link" />

<h2 class="mt-8 mb-1 text-sm font-medium">Permissions it asks for</h2>
<p class="mb-3 text-sm text-muted-foreground">
	Whoever adds the bot can turn any of these off. They go into a role of its own. Everyone's
	permissions apply to it too, so ask only for what it needs on top.
</p>
<PermissionSwitches value={asked} onChange={(value) => (asked = value)} />
<Button
	class="mt-4"
	disabled={busy || asked.toString() === saved}
	onclick={() => save({ install_permissions: asked.toString() })}
>
	Save permissions
</Button>
