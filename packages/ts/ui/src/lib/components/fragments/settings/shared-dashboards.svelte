<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import {
		listSharedDashboards,
		onSharingChange,
		stopSharing
	} from '@slyng/app-core/stores/dashboards.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import type { SharedDashboard } from '@slyng/types';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';

	let shared = $state<SharedDashboard[]>([]);
	let failed = $state(false);

	async function load() {
		try {
			shared = await listSharedDashboards();
			failed = false;
		} catch {
			failed = true;
		}
	}
	onMount(() => {
		void load();
		return onSharingChange(load);
	});

	async function stop(bot: SharedDashboard) {
		try {
			await stopSharing(bot.bot_did);
			toast.success(`${bot.bot_name} isn't told who you are anymore`);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't change that");
		}
	}
</script>

<section class="mt-8">
	<h2 class="mb-1 text-sm font-medium">Dashboards that know who you are</h2>
	<p class="mb-3 text-sm text-muted-foreground">
		You let these bots see your ID, username, name and picture. After you stop, they may still have
		what they got before.
	</p>
	{#if shared.length}
		<ul class="divide-y divide-border rounded-lg border border-border bg-card px-3">
			{#each shared as bot (bot.bot_did)}
				<li class="flex items-center gap-3 py-2">
					<Avatar.Root class="h-8 w-8 shrink-0">
						{#if bot.bot_avatar_url}<Avatar.Image src={proxied(bot.bot_avatar_url)} alt="" />{/if}
						<Avatar.Fallback class="text-xs">
							{bot.bot_name.slice(0, 2).toUpperCase()}
						</Avatar.Fallback>
					</Avatar.Root>
					<span class="min-w-0 flex-1 truncate text-sm font-medium">{bot.bot_name}</span>
					<Button
						variant="outline"
						size="sm"
						class="tap:h-11"
						aria-label="Stop sharing with {bot.bot_name}"
						onclick={() => stop(bot)}
					>
						Stop sharing
					</Button>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="text-sm text-muted-foreground">
			{failed ? "Couldn't load them. Try again later." : 'None.'}
		</p>
	{/if}
</section>
