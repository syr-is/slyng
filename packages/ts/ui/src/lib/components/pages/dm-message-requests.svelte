<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { ChevronRight, MailQuestion } from '@lucide/svelte';
	import { conversationName, getConversations } from '@slyng/app-core/stores/conversations.svelte';
	import { federatedHandle, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import { getRelations } from '@slyng/app-core/stores/relations.svelte';
	import { formatAgo } from '@slyng/app-core/utils/date';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import BotBadge from '../fragments/bot-badge.svelte';

	const conversations = getConversations();
	const relations = getRelations();
</script>

<div class="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
	<MailQuestion class="h-4 w-4 text-muted-foreground" />
	<h1 class="text-sm font-semibold">Message requests</h1>
</div>

<main class="flex-1 overflow-y-auto">
	<div class="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
		<p class="text-xs text-muted-foreground">
			First messages from people who aren't your friends, and from bots, wait here. You aren't
			notified about them.
		</p>
		{#if !conversations.loaded}
			<p class="p-4 text-center text-xs text-muted-foreground">Loading…</p>
		{:else if !conversations.requests.length}
			<p
				class="rounded-md border border-dashed border-border bg-muted/20 p-4 text-center text-xs text-muted-foreground"
			>
				No message requests.
			</p>
		{:else}
			<ul class="space-y-1">
				{#each conversations.requests as c (c.id)}
					{@const did = c.other_user_id ?? ''}
					{@const profile = resolveProfile(
						did,
						c.other_user_instance_url ?? relations.instanceFor(did)
					)}
					{@const name = conversationName(c)}
					<li>
						<a
							href="/channels/@me/{c.id}"
							class="flex items-center gap-3 rounded-md border border-border bg-card px-3 py-2 hover:bg-accent"
						>
							<Avatar.Root class="h-9 w-9 shrink-0">
								{#if profile.avatar_url}
									<Avatar.Image src={proxied(profile.avatar_url)} alt="" />
								{/if}
								<Avatar.Fallback class="text-xs">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
							</Avatar.Root>
							<div class="min-w-0 flex-1">
								<p class="flex items-center gap-1.5 text-sm font-medium">
									<span class="truncate">{name}</span>
									<BotBadge {profile} />
								</p>
								<p class="truncate font-mono text-[11px] text-muted-foreground">
									{federatedHandle(profile, did)}{c.last_message_at
										? ` · ${formatAgo(c.last_message_at)}`
										: ''}
								</p>
							</div>
							<ChevronRight class="h-4 w-4 shrink-0 text-muted-foreground" />
						</a>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</main>
