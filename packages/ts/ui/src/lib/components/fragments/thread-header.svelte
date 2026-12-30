<script lang="ts">
	import { goto } from '$app/navigation';
	import { Button } from '@slyng/ui/button';
	import * as DropdownMenu from '@slyng/ui/dropdown-menu';
	import { api } from '@slyng/app-core/api';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { getPerms } from '@slyng/app-core/stores/perms.svelte';
	import { setFollowing, updateThread } from '@slyng/app-core/stores/threads.svelte';
	import { isArchived, Permissions, type ThreadView } from '@slyng/types';
	import {
		Archive,
		ArchiveRestore,
		MessagesSquare,
		MoreVertical,
		Pencil,
		Trash2
	} from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import NotificationMenu from './notification-menu.svelte';
	import ThreadDialog from './thread-dialog.svelte';

	const {
		thread,
		serverId,
		parentName
	}: { thread: ThreadView; serverId: string; parentName: string } = $props();

	const perms = getPerms();
	const auth = getAuth();
	const parentHref = $derived(
		`/channels/${encodeURIComponent(serverId)}/${encodeURIComponent(thread.parent_id)}`
	);
	const canModerate = $derived(perms.canInChannel(thread.parent_id, Permissions.MANAGE_CHANNELS));
	const canManage = $derived(canModerate || thread.created_by === auth.identity?.did);
	const canSend = $derived(perms.canInChannel(thread.parent_id, Permissions.SEND_MESSAGES));
	const archived = $derived(isArchived(thread));
	let renaming = $state(false);

	async function run(action: () => Promise<unknown>) {
		try {
			await action();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Something went wrong');
		}
	}

	const toggleFollow = () => run(() => setFollowing(thread.id, !thread.following));

	const remove = () =>
		run(async () => {
			await api.channels.delete(thread.id);
			await goto(parentHref);
		});
</script>

<div class="flex min-w-0 items-center gap-2">
	<MessagesSquare class="h-5 w-5 shrink-0 text-muted-foreground" />
	<div class="flex min-w-0 flex-col sm:flex-row sm:items-baseline sm:gap-2">
		<h1 class="truncate font-semibold text-foreground">{thread.name}</h1>
		<a href={parentHref} class="truncate text-xs text-muted-foreground hover:underline">
			in #{parentName}
		</a>
	</div>
	{#if archived}
		<span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
			>Archived</span
		>
	{/if}
	<Button size="sm" variant="outline" class="hidden shrink-0 sm:inline-flex" onclick={toggleFollow}>
		{thread.following ? 'Unfollow' : 'Follow'}
	</Button>
	<DropdownMenu.Root>
		<DropdownMenu.Trigger
			aria-label="Thread options"
			class="flex size-8 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
		>
			<MoreVertical class="h-4 w-4" />
		</DropdownMenu.Trigger>
		<DropdownMenu.Content class="w-48">
			<DropdownMenu.Item class="sm:hidden" onclick={toggleFollow}>
				<MessagesSquare class="mr-2 h-4 w-4" />
				{thread.following ? 'Unfollow' : 'Follow'}
			</DropdownMenu.Item>
			<NotificationMenu {serverId} channelId={thread.id} parentId={thread.parent_id} />
			{#if canManage}
				<DropdownMenu.Item onclick={() => (renaming = true)}>
					<Pencil class="mr-2 h-4 w-4" />
					Rename
				</DropdownMenu.Item>
			{/if}
			{#if archived && canSend}
				<DropdownMenu.Item onclick={() => run(() => updateThread(thread.id, { archived: false }))}>
					<ArchiveRestore class="mr-2 h-4 w-4" />
					Reopen
				</DropdownMenu.Item>
			{:else if !archived && canManage}
				<DropdownMenu.Item onclick={() => run(() => updateThread(thread.id, { archived: true }))}>
					<Archive class="mr-2 h-4 w-4" />
					Archive
				</DropdownMenu.Item>
			{/if}
			{#if canModerate}
				<DropdownMenu.Item class="text-destructive" onclick={remove}>
					<Trash2 class="mr-2 h-4 w-4" />
					Move to trash
				</DropdownMenu.Item>
			{/if}
		</DropdownMenu.Content>
	</DropdownMenu.Root>
</div>

{#if renaming}
	<ThreadDialog
		target={{ threadId: thread.id, name: thread.name }}
		onClose={() => (renaming = false)}
	/>
{/if}
