<script lang="ts">
	import * as DropdownMenu from '@slyng/ui/dropdown-menu';
	import { getNotifications, setLevel } from '@slyng/app-core/stores/notifications.svelte';
	import { NotificationLevelSchema, type NotificationLevel } from '@slyng/types';
	import { Bell } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';

	/** Goes inside a dropdown menu: what this server or channel notifies about. */
	const {
		serverId,
		channelId,
		parentId
	}: { serverId: string; channelId?: string; /** For a thread. */ parentId?: string } = $props();

	const notifications = getNotifications();
	const target = $derived(channelId ?? serverId);
	const value = $derived(
		channelId ? (notifications.chosen(channelId) ?? 'inherit') : notifications.levelFor(serverId)
	);
	const LABELS: Record<NotificationLevel, string> = {
		all: 'Every message',
		mentions: 'Only mentions',
		none: 'Nothing'
	};

	async function pick(next: string) {
		try {
			await setLevel(target, next === 'inherit' ? null : NotificationLevelSchema.parse(next));
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't change notifications");
		}
	}
</script>

<DropdownMenu.Sub>
	<DropdownMenu.SubTrigger>
		<Bell class="mr-2 h-4 w-4" />
		Notifications
	</DropdownMenu.SubTrigger>
	<DropdownMenu.SubContent>
		<DropdownMenu.RadioGroup {value} onValueChange={pick}>
			{#if channelId}
				<DropdownMenu.RadioItem value="inherit">
					{#if parentId}
						Usual for threads ({LABELS[
							notifications.threadLevel(serverId, parentId)
						].toLowerCase()})
					{:else}
						Same as server ({LABELS[notifications.levelFor(serverId)].toLowerCase()})
					{/if}
				</DropdownMenu.RadioItem>
			{/if}
			{#each NotificationLevelSchema.options as level (level)}
				<DropdownMenu.RadioItem value={level}>{LABELS[level]}</DropdownMenu.RadioItem>
			{/each}
		</DropdownMenu.RadioGroup>
	</DropdownMenu.SubContent>
</DropdownMenu.Sub>
