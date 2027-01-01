<script lang="ts">
	// The bots of this site that their owners put on the list.
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import { getInstance, loadAdminStatus } from '@slyng/app-core/stores/instance.svelte';
	import {
		listPublicBots,
		onBotListChange,
		setBotListing,
		type PageParams
	} from '@slyng/app-core/stores/integrations.svelte';
	import {
		displayName,
		federatedHandle,
		resolveProfile
	} from '@slyng/app-core/stores/profiles.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import type { ListedBotView } from '@slyng/types';
	import { ArrowLeft } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import ConfirmDialog from '../fragments/confirm-dialog.svelte';
	import PaginatedTable from '../fragments/paginated-table.svelte';

	const instance = getInstance();
	let refreshSignal = $state(0);
	let showsBlocked = $state(false);
	let removing = $state<ListedBotView | null>(null);

	onMount(() => {
		void loadAdminStatus();
		return onBotListChange(() => refreshSignal++);
	});

	async function load({ filters, ...params }: PageParams & { filters: Record<string, unknown> }) {
		try {
			const page = await listPublicBots(params, !!filters.blocked);
			showsBlocked = !!filters.blocked;
			return page;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load the bots");
			throw err;
		}
	}

	async function allow(bot: ListedBotView) {
		try {
			await setBotListing(bot.did, true);
			toast.success('Its owner can put it on the list again');
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'That did not work');
		}
	}
</script>

<main class="min-w-0 flex-1 overflow-y-auto">
	<div class="mx-auto max-w-2xl p-4 pb-24 md:p-6 md:pb-24">
		<div class="mb-2 flex items-center gap-2">
			<Button variant="ghost" size="icon-lg" href="/channels/@me" aria-label="Back">
				<ArrowLeft />
			</Button>
			<h1 class="min-w-0 flex-1 truncate text-xl font-semibold">Public bots</h1>
		</div>
		<p class="mb-6 text-sm text-muted-foreground">
			Made by people here, who run them and see what their bot sees. You can add one to a server you
			manage.
		</p>

		<PaginatedTable
			columns={[{ key: 'bot', label: 'Bot' }]}
			filters={instance.isAdmin
				? [
						{
							key: 'blocked',
							kind: 'select',
							label: 'Show',
							placeholder: 'On the list',
							options: [{ value: 'true', label: 'Taken off by an admin' }]
						}
					]
				: []}
			{load}
			{refreshSignal}
			rowKey={(bot: ListedBotView) => bot.did}
			searchPlaceholder="Search bots"
			emptyLabel="No bots found"
		>
			{#snippet cell(bot: ListedBotView)}
				{@const owner = resolveProfile(bot.owner_did, bot.owner_instance_url)}
				<div class="flex gap-3">
					<Avatar.Root class="h-10 w-10 shrink-0">
						{#if bot.avatar_url}<Avatar.Image src={proxied(bot.avatar_url)} alt="" />{/if}
						<Avatar.Fallback class="text-xs">{bot.name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
					</Avatar.Root>
					<div class="min-w-0 flex-1">
						<h2 class="text-sm font-medium [overflow-wrap:anywhere]">{bot.name}</h2>
						<p class="line-clamp-3 text-sm [overflow-wrap:anywhere]">{bot.description}</p>
						<p class="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
							By {#if bot.team_name}{bot.team_name}{:else}<span
									title={federatedHandle(owner, bot.owner_did)}
									>{displayName(owner, bot.owner_did)}</span
								>{/if}
							· {bot.server_count === 1 ? '1 server' : `${bot.server_count} servers`}
						</p>
						<div class="mt-2 flex flex-wrap gap-2">
							{#if showsBlocked}
								<Button
									variant="outline"
									class="h-9 tap:h-11"
									aria-label="Allow {bot.name} on the list again"
									onclick={() => allow(bot)}>Allow again</Button
								>
							{:else}
								<Button
									class="h-9 tap:h-11"
									aria-label="Add {bot.name} to a server"
									href="/bots/{encodeURIComponent(bot.did)}/install">Add to a server</Button
								>
								{#if instance.isAdmin}
									<Button
										variant="outline"
										class="h-9 tap:h-11"
										aria-label="Take {bot.name} off the list"
										onclick={() => (removing = bot)}>Take off the list</Button
									>
								{/if}
							{/if}
						</div>
					</div>
				</div>
			{/snippet}
		</PaginatedTable>
	</div>
</main>

{#if removing}
	{@const { did, name } = removing}
	<ConfirmDialog
		title="Take {name} off the list?"
		text="Its owner can't put it back until you allow it again. It stays in the servers it is in, and its link keeps working."
		action="Take off"
		run={() => setBotListing(did, false)}
		onClose={() => (removing = null)}
	/>
{/if}
