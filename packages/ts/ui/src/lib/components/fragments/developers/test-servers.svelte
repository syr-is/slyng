<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import { onIntegrationsChange } from '@slyng/app-core/stores/integrations.svelte';
	import {
		createTestServer,
		deleteTestServer,
		listTestServers,
		resetTestServer
	} from '@slyng/app-core/stores/sandboxes';
	import type { BotView, TestServerView } from '@slyng/types';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import PersonRow from './person-row.svelte';
	import { tellProblem } from './problem';

	const { bot, mayChange }: { bot: BotView; mayChange: boolean } = $props();
	let servers = $state<TestServerView[] | null>(null);
	let busy = $state(false);
	let asking = $state<{ server: TestServerView; what: 'reset' | 'delete' } | null>(null);

	async function load() {
		try {
			servers = await listTestServers(bot.did);
		} catch (err) {
			tellProblem(err, "Couldn't load the test servers");
		}
	}
	onMount(() => {
		void load();
		return onIntegrationsChange(load);
	});

	async function make() {
		busy = true;
		try {
			await createTestServer(bot.did);
			await load();
		} catch (err) {
			tellProblem(err, "Couldn't make the server");
		}
		busy = false;
	}
</script>

<section class="mt-8 space-y-3" aria-label="Test servers">
	<h2 class="text-sm font-medium">Test servers</h2>
	<p class="text-sm text-muted-foreground">
		A private server with the bot already in it. Only people who make or test the bot can join with
		an invite.
	</p>
	{#if servers?.length}
		<ul class="divide-y divide-border rounded-lg border border-border bg-card">
			{#each servers as server (server.id)}
				<PersonRow name={server.name} picture={null} hint="Made by {server.owner.name}">
					{#if server.member}
						<Button variant="outline" class="h-9" href="/channels/{encodeURIComponent(server.id)}">
							Open
						</Button>
					{/if}
					{#if mayChange}
						<Button
							variant="outline"
							class="h-9"
							onclick={() => (asking = { server, what: 'reset' })}
						>
							Reset
						</Button>
						<Button
							variant="destructive"
							class="h-9"
							onclick={() => (asking = { server, what: 'delete' })}
						>
							Delete
						</Button>
					{/if}
				</PersonRow>
			{/each}
		</ul>
	{/if}
	{#if mayChange}
		<Button variant="outline" disabled={busy || bot.sandbox?.off} onclick={make}>
			Make a test server
		</Button>
	{/if}
</section>

{#if asking}
	{@const { server, what } = asking}
	<ConfirmDialog
		title="{what === 'reset' ? 'Reset' : 'Delete'} {server.name}?"
		text={what === 'reset'
			? 'All its messages are cleared, and commands the bot has only there. Channels and members stay.'
			: 'It is gone for everyone in it, with all its messages.'}
		action={what === 'reset' ? 'Reset' : 'Delete'}
		run={async () => {
			await (what === 'reset' ? resetTestServer : deleteTestServer)(bot.did, server.id);
			toast.success(what === 'reset' ? 'Reset' : 'Deleted');
			await load();
		}}
		onClose={() => (asking = null)}
	/>
{/if}
