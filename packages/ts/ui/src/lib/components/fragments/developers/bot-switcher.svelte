<script lang="ts">
	// Between the live bot and its sandboxes, which all have the same pages.
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { Button } from '@slyng/ui/button';
	import * as DropdownMenu from '@slyng/ui/dropdown-menu';
	import { mayWith } from '@slyng/app-core/stores/integrations.svelte';
	import type { BotView } from '@slyng/types';
	import { Check, ChevronDown, FlaskConical, Plus, Rocket } from '@lucide/svelte';
	import SandboxDialog from './sandbox-dialog.svelte';

	const { bot }: { bot: BotView } = $props();
	const production = $derived(bot.production?.did ?? bot.did);
	const sandboxes = $derived(bot.sandboxes ?? []);
	const mayAdd = $derived(
		(bot.sandbox ? mayWith(bot, 'write') : mayWith(bot, 'add_sandbox')) &&
			sandboxes.length < (bot.sandbox_limit ?? 0)
	);
	let making = $state(false);

	/** On the same page of it, if it has one. */
	function open(did: string) {
		const tab = page.url.searchParams.get('tab');
		const stays = tab && !['sandbox', 'copy'].includes(tab);
		void goto(`/developers/${encodeURIComponent(did)}${stays ? `?tab=${tab}` : ''}`);
	}
</script>

{#if sandboxes.length || mayAdd}
	<div class="mb-6 flex flex-wrap items-center gap-3">
		<DropdownMenu.Root>
			<DropdownMenu.Trigger>
				{#snippet child({ props })}
					<Button
						{...props}
						variant="outline"
						class="h-9 max-w-full"
						aria-label="Showing {bot.sandbox?.name ?? 'Production'}. Switch"
					>
						{#if bot.sandbox}<FlaskConical />{:else}<Rocket />{/if}
						<span class="truncate">{bot.sandbox?.name ?? 'Production'}</span>
						<ChevronDown class="text-muted-foreground" />
					</Button>
				{/snippet}
			</DropdownMenu.Trigger>
			<DropdownMenu.Content align="start" class="w-64">
				<DropdownMenu.Item onclick={() => open(production)}>
					<Rocket class="mr-2 h-4 w-4" />
					Production
					{#if !bot.sandbox}<Check class="ml-auto h-4 w-4" />{/if}
				</DropdownMenu.Item>
				{#each sandboxes as one (one.did)}
					<DropdownMenu.Item onclick={() => open(one.did)}>
						<FlaskConical class="mr-2 h-4 w-4 shrink-0" />
						<span class="truncate">{one.name}</span>
						{#if one.off}<span class="ml-1 text-xs text-muted-foreground">off</span>{/if}
						{#if one.did === bot.did}<Check class="ml-auto h-4 w-4 shrink-0" />{/if}
					</DropdownMenu.Item>
				{/each}
				{#if mayAdd}
					<DropdownMenu.Separator />
					<DropdownMenu.Item onclick={() => (making = true)}>
						<Plus class="mr-2 h-4 w-4" />
						New sandbox
					</DropdownMenu.Item>
				{/if}
			</DropdownMenu.Content>
		</DropdownMenu.Root>
		{#if bot.sandbox}
			<p class="min-w-0 text-xs text-muted-foreground">
				{bot.sandbox.off
					? 'Switched off, as its end date has passed.'
					: 'For trying things out. Nothing here reaches the live bot.'}
			</p>
		{/if}
	</div>
{/if}

{#if making}
	<SandboxDialog {bot} {production} onCreated={open} onClose={() => (making = false)} />
{/if}
