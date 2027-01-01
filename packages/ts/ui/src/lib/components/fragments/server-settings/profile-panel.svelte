<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import { toast } from 'svelte-sonner';
	import { api } from '@slyng/app-core/api';
	import { getServerState, upsertServer } from '@slyng/app-core/stores/servers.svelte';
	import { getPerms } from '@slyng/app-core/stores/perms.svelte';
	import SwitchRow from '../developers/switch-row.svelte';
	import ImageField from '../image-field.svelte';

	const { serverId }: { serverId: string } = $props();

	const serverState = getServerState();
	const perms = getPerms();
	const server = $derived(serverState.activeServer);
	const canEdit = $derived(perms.canManageServer);

	let name = $state('');
	let description = $state('');
	let iconUrl = $state<string | null>(null);
	let bannerUrl = $state<string | null>(null);
	let inviteBgUrl = $state<string | null>(null);
	let saving = $state(false);

	/** Compared as text, so that other changes to the server leave what is being typed alone. */
	const saved = $derived(
		JSON.stringify([
			server?.name ?? '',
			server?.description ?? '',
			server?.icon_url ?? null,
			server?.banner_url ?? null,
			server?.invite_background_url ?? null
		])
	);
	$effect(() => {
		[name, description, iconUrl, bannerUrl, inviteBgUrl] = JSON.parse(saved);
	});

	async function allowBots(bots_for_members: boolean) {
		try {
			await api.servers.update(serverId, { bots_for_members });
			upsertServer({ id: serverId, bots_for_members });
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't change that");
		}
	}

	async function save() {
		if (!name.trim()) return;
		saving = true;
		try {
			await api.servers.update(serverId, {
				name: name.trim(),
				description: description.trim() || undefined,
				icon_url: iconUrl,
				banner_url: bannerUrl,
				invite_background_url: inviteBgUrl
			});
			upsertServer({
				id: serverId,
				name: name.trim(),
				description: description.trim() || null,
				icon_url: iconUrl,
				banner_url: bannerUrl,
				invite_background_url: inviteBgUrl,
				owner_id: server?.owner_id ?? '',
				member_count: server?.member_count ?? 0
			});
			toast.success('Server updated');
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Failed to update');
		}
		saving = false;
	}
</script>

<div class="space-y-4">
	<div class="space-y-2">
		<label for="srv-name" class="text-sm font-medium">Server Name</label>
		<Input id="srv-name" bind:value={name} disabled={!canEdit} />
	</div>
	<div class="space-y-2">
		<label for="srv-desc" class="text-sm font-medium">Description</label>
		<Input id="srv-desc" bind:value={description} placeholder="What's this server about?" disabled={!canEdit} />
	</div>
	<ImageField label="Icon" value={iconUrl} onChange={(v) => (iconUrl = v)} aspect="square" />
	<ImageField label="Banner" value={bannerUrl} onChange={(v) => (bannerUrl = v)} aspect="banner" />
	<ImageField
		label="Invite page background"
		value={inviteBgUrl}
		onChange={(v) => (inviteBgUrl = v)}
		aspect="wide"
	/>

	<div class="rounded-lg border border-border bg-card px-3">
		<SwitchRow
			label="Bots may act for members"
			hint="Only bots that are in this server, and only for people who allowed it. They can never do more than that person."
			checked={server?.bots_for_members !== false}
			disabled={!canEdit}
			onChange={allowBots}
		/>
	</div>

	{#if canEdit}
		<div class="pt-2">
			<Button onclick={save} disabled={saving || !name.trim()}>
				{saving ? 'Saving…' : 'Save changes'}
			</Button>
		</div>
	{:else}
		<p class="text-xs text-muted-foreground">You don't have permission to edit the server.</p>
	{/if}
</div>
