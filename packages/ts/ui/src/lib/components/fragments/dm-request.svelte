<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import { File, Image } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import type { DmRequestContext } from '@slyng/types';
	import { api } from '@slyng/app-core/api';
	import {
		answerRequest,
		conversationName,
		loadRequestContext
	} from '@slyng/app-core/stores/conversations.svelte';
	import type { MessageData } from '@slyng/app-core/stores/messages.svelte';
	import type { DmChannelView } from '@slyng/app-core/stores/normalize';
	import {
		displayName,
		federatedHandle,
		resolveProfile
	} from '@slyng/app-core/stores/profiles.svelte';
	import { getRelations } from '@slyng/app-core/stores/relations.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import BotBadge from './bot-badge.svelte';
	import ConfirmDialog from './confirm-dialog.svelte';

	/**
	 * A conversation its reader hasn't accepted. Shows words only: no pictures,
	 * files, previews or links that work, since a stranger picked them.
	 */
	const { conversation, messages }: { conversation: DmChannelView; messages: MessageData[] } =
		$props();

	const relations = getRelations();
	const did = $derived(conversation.other_user_id ?? '');
	const profile = $derived(
		resolveProfile(did, conversation.other_user_instance_url ?? relations.instanceFor(did))
	);
	const name = $derived(conversationName(conversation));
	let context = $state<DmRequestContext | null>(null);
	let busy = $state(false);
	let blocking = $state(false);

	onMount(async () => {
		// Only a hint: without it the rest still works.
		context = await loadRequestContext(conversation.id).catch(() => null);
	});

	const inCommon = $derived(
		[
			context?.servers.length && `Servers in common: ${list(context.servers)}`,
			context?.friends.length &&
				`Friends in common: ${list(
					context.friends.map((f) => displayName(resolveProfile(f, relations.instanceFor(f)), f))
				)}`
		].filter(Boolean)
	);

	function list(names: string[]): string {
		const more = names.length - 3;
		return names.slice(0, 3).join(', ') + (more > 0 ? ` and ${more} more` : '');
	}

	async function answer(action: 'accept' | 'decline') {
		busy = true;
		try {
			await answerRequest(conversation.id, action);
			if (action === 'decline') await goto('/channels/@me/message-requests');
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Something went wrong');
		}
		busy = false;
	}

	async function block() {
		await api.relations.block(did);
		await goto('/channels/@me/message-requests');
	}
</script>

<div class="flex-1 overflow-y-auto px-4 py-4" data-testid="request-messages">
	<div class="flex min-h-full flex-col justify-end gap-3">
		{#each messages as message (message.id)}
			<div>
				<p class="text-xs text-muted-foreground">
					{new Date(message.created_at).toLocaleString([], {
						dateStyle: 'medium',
						timeStyle: 'short'
					})}
				</p>
				{#if message.content || message.poll}
					<p class="text-sm break-words whitespace-pre-wrap">
						{message.content || message.poll?.question}
					</p>
				{/if}
				{#each message.attachments ?? [] as attachment, i (i)}
					{@const isImage = attachment.mime_type.startsWith('image/')}
					{@const Icon = isImage ? Image : File}
					<p class="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
						<Icon class="h-4 w-4 shrink-0" />
						{isImage ? 'Picture' : 'File'}, shown once you accept
					</p>
				{/each}
			</div>
		{/each}
	</div>
</div>

<section
	class="shrink-0 space-y-3 border-t border-border bg-card p-4"
	aria-label="Message request"
>
	<div class="flex items-center gap-3">
		<Avatar.Root class="h-10 w-10 shrink-0">
			{#if profile.avatar_url}
				<Avatar.Image src={proxied(profile.avatar_url)} alt={name} />
			{/if}
			<Avatar.Fallback class="text-xs">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
		</Avatar.Root>
		<div class="min-w-0 flex-1">
			<p class="flex items-center gap-1.5 text-sm font-medium">
				<span class="truncate">{name}</span>
				<BotBadge {profile} />
			</p>
			<p class="truncate font-mono text-[11px] text-muted-foreground">
				{federatedHandle(profile, did)}
			</p>
		</div>
	</div>
	<div class="space-y-0.5 text-xs text-muted-foreground">
		{#each inCommon as line (line)}<p>{line}</p>{/each}
		{#if context && !inCommon.length}<p>You have no servers or friends in common.</p>{/if}
		<p>Accept to write back and see pictures and files. They aren't told if you decline.</p>
	</div>
	<div class="flex flex-wrap gap-2">
		<Button class="tap:h-11" disabled={busy} onclick={() => answer('accept')}>Accept</Button>
		<Button class="tap:h-11" variant="outline" disabled={busy} onclick={() => answer('decline')}>
			Decline
		</Button>
		<Button
			class="text-destructive hover:text-destructive tap:h-11"
			variant="ghost"
			disabled={busy}
			onclick={() => (blocking = true)}
		>
			Block
		</Button>
	</div>
</section>

{#if blocking}
	<ConfirmDialog
		title="Block {name}?"
		text="You won't be able to write to each other or see each other's posts and stories. They will see that you blocked them. You can undo it under Blocked."
		action="Block"
		run={block}
		onClose={() => (blocking = false)}
	/>
{/if}
