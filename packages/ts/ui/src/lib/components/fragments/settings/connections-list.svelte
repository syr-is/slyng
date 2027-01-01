<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { abilityText, type Connection, type ConnectionGrant } from '@slyng/types';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import { identityText } from '../permissions/texts';

	const {
		connections,
		failed = false,
		onRemove,
		onEndGrant
	}: {
		/** Null while it is loading. */
		connections: Connection[] | null;
		failed?: boolean;
		onRemove: (connection: Connection) => Promise<unknown>;
		onEndGrant: (grant: ConnectionGrant) => Promise<unknown>;
	} = $props();

	let removing = $state<Connection | null>(null);

	const day = (at: string) => new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' });
	const until = (at: string | null) => (at ? `Until ${day(at)}` : 'Until you remove it');
	const where = ({ servers }: ConnectionGrant) =>
		servers ? `In ${servers.map((s) => s.name).join(', ')}` : 'In every server where you both are';
	const inServers = ({ abilities }: ConnectionGrant) =>
		abilities.some((id) => abilityText(id).inServers);
</script>

{#if connections?.length}
	<ul class="space-y-2">
		{#each connections as one (one.id)}
			<li class="rounded-lg border border-border bg-card p-3" data-testid="connection">
				<div class="flex items-center gap-3">
					<Avatar.Root class="h-9 w-9 shrink-0">
						{#if one.avatar_url}<Avatar.Image src={proxied(one.avatar_url)} alt="" />{/if}
						<Avatar.Fallback class="text-xs">{one.name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
					</Avatar.Root>
					<div class="min-w-0 flex-1">
						<p class="truncate text-sm font-medium">{one.name}</p>
						<p class="truncate text-xs text-muted-foreground">
							{one.kind === 'website' ? (one.origin ?? 'Website') : 'Bot'} · {one.last_used_at
								? `Last used ${day(one.last_used_at)}`
								: 'Not used yet'}
						</p>
					</div>
					<Button
						variant="outline"
						size="sm"
						class="tap:h-11"
						aria-label="Remove {one.name}"
						onclick={() => (removing = one)}
					>
						Remove
					</Button>
				</div>

				<p class="mt-2 text-sm text-muted-foreground">
					{identityText(one.identity, one.kind, one.server?.name)}
				</p>
				{#each one.grants as grant (grant.id)}
					<div class="mt-3 border-t border-border pt-3 text-sm">
						<p class="font-medium">It can</p>
						<ul class="list-disc space-y-0.5 pl-5">
							{#each grant.abilities as id (id)}
								<li class="break-words">{abilityText(id).title}</li>
							{/each}
						</ul>
						<div class="mt-1 flex flex-wrap items-center gap-x-3">
							<p class="min-w-0 flex-1 text-xs break-words text-muted-foreground">
								{#if inServers(grant)}{where(grant)} ·{/if}
								{until(grant.expires_at)}
							</p>
							{#if one.grants.length > 1}
								<Button
									variant="ghost"
									size="sm"
									class="tap:h-11"
									onclick={() => onEndGrant(grant)}
								>
									End this
								</Button>
							{/if}
						</div>
					</div>
				{:else}
					<p class="text-xs text-muted-foreground">{until(one.expires_at)}</p>
				{/each}
			</li>
		{/each}
	</ul>
{:else}
	<p class="text-sm text-muted-foreground">
		{#if failed}Couldn't load them. Try again later.
		{:else if connections}None. When you let a bot act for you or sign in to a website with Slyng,
			you find it here.
		{:else}Loading…{/if}
	</p>
{/if}

{#if removing}
	{@const one = removing}
	<ConfirmDialog
		title="Remove {one.name}?"
		text={one.kind === 'website'
			? 'It has to ask you again at the next sign-in. It may keep what it already knows.'
			: 'It can no longer act for you. What it did stays, and it may keep what it already knows.'}
		action="Remove"
		run={() => onRemove(one)}
		onClose={() => (removing = null)}
	/>
{/if}
