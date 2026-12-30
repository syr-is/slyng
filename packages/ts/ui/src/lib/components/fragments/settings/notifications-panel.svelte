<script lang="ts">
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import {
		disablePush,
		enablePush,
		getNotifications,
		pushSupported,
		setPreviews
	} from '@slyng/app-core/stores/notifications.svelte';
	import { toast } from 'svelte-sonner';

	const auth = getAuth();
	const notifications = getNotifications();
	let busy = $state(false);

	async function run(action: () => Promise<void>) {
		busy = true;
		try {
			await action();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Something went wrong');
		}
		busy = false;
	}

	const togglePush = () =>
		run(async () => {
			const did = auth.identity?.did;
			if (did) await (notifications.onThisDevice ? disablePush(did) : enablePush(did));
		});
</script>

{#snippet option(label: string, hint: string, checked: boolean, onclick: () => void)}
	<label class="flex items-center justify-between gap-4 p-4">
		<span>
			<span class="block text-sm font-medium">{label}</span>
			<span class="block text-xs text-muted-foreground">{hint}</span>
		</span>
		<input
			type="checkbox"
			{checked}
			disabled={busy}
			onclick={(event) => {
				// The box follows the saved setting, not the click.
				event.preventDefault();
				onclick();
			}}
			class="h-4 w-4 shrink-0 cursor-pointer accent-primary"
		/>
	</label>
{/snippet}

<div class="divide-y divide-border rounded-lg border border-border bg-card">
	{#if pushSupported()}
		{@render option(
			'Notify me on this device',
			'About mentions and direct messages, even when Slyng is closed.',
			notifications.onThisDevice,
			togglePush
		)}
	{:else}
		<p class="p-4 text-sm text-muted-foreground">
			Notifications aren't available here. They work when you open Slyng in a browser. On an iPhone
			or iPad, add it to your Home Screen first and open it from there.
		</p>
	{/if}
	{@render option(
		'Show message text',
		'Off, a notification only says who wrote and where. On, it can show up on a locked screen.',
		notifications.previews,
		() => run(() => setPreviews(!notifications.previews))
	)}
</div>
<p class="mt-3 text-sm text-muted-foreground">
	To mute a server or a channel, or hear about every message, open its menu and choose
	Notifications. Nothing is sent while your status is Do Not Disturb.
</p>
