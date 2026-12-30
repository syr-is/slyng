<script lang="ts">
	import { onDestroy } from 'svelte';
	import * as Dialog from '@slyng/ui/dialog';
	import { Input } from '@slyng/ui/input';
	import { toast } from 'svelte-sonner';
	import { searchMessages } from '@slyng/app-core/encryption/conversation-security.svelte';
	import type { MessageData } from '@slyng/app-core/stores/messages.svelte';
	import { displayName, getProfile } from '@slyng/app-core/stores/profiles.svelte';

	/** The server can't read these messages, so this browser looks through them. */
	const {
		channelId,
		onClose,
		onJump
	}: { channelId: string; onClose: () => void; onJump: (id: string) => void } = $props();

	const MAX_RESULTS = 100;
	let query = $state('');
	let results = $state<MessageData[]>([]);
	let searching = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let running: AbortController | undefined;

	function stop() {
		clearTimeout(timer);
		running?.abort();
	}
	onDestroy(stop);

	function change() {
		stop();
		results = [];
		searching = !!query.trim();
		if (searching) timer = setTimeout(search, 300);
	}

	async function search() {
		const search = (running = new AbortController());
		try {
			await searchMessages(
				channelId,
				query.trim(),
				(matches) => {
					results = [...results, ...matches].slice(0, MAX_RESULTS);
					if (results.length === MAX_RESULTS) search.abort();
				},
				search.signal
			);
		} catch (err) {
			if (search.signal.aborted) return;
			toast.error(err instanceof Error ? err.message : 'Search failed');
		}
		if (running === search) searching = false;
	}
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="flex max-h-[80vh] flex-col sm:max-w-lg">
		<Dialog.Header>
			<Dialog.Title>Search this conversation</Dialog.Title>
			<Dialog.Description>The search runs on your device, so it can take a moment.</Dialog.Description>
		</Dialog.Header>
		<Input
			bind:value={query}
			oninput={change}
			placeholder="Words or a file name"
			aria-label="Search this conversation"
			autocomplete="off"
		/>
		<ul class="min-h-0 space-y-1 overflow-y-auto" aria-label="Results">
			{#each results as message (message.id)}
				<li>
					<button
						type="button"
						class="w-full rounded-md px-3 py-2 text-left hover:bg-accent"
						onclick={() => onJump(message.id)}
					>
						<span class="flex items-baseline gap-2 text-xs text-muted-foreground">
							<span class="truncate font-medium text-foreground">
								{displayName(getProfile(message.sender_id), message.sender_id)}
							</span>
							{new Date(message.written_at ?? message.created_at).toLocaleString([], {
								dateStyle: 'medium',
								timeStyle: 'short'
							})}
						</span>
						<span class="line-clamp-2 break-words text-sm">
							{message.content || message.attachments?.map((a) => a.filename).join(', ')}
						</span>
					</button>
				</li>
			{/each}
		</ul>
		{#if searching}
			<p class="text-sm text-muted-foreground">Searching…</p>
		{:else if query.trim() && !results.length}
			<p class="text-sm text-muted-foreground">Nothing found.</p>
		{/if}
	</Dialog.Content>
</Dialog.Root>
