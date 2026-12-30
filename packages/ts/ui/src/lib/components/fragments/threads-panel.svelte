<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import * as Dialog from '@slyng/ui/dialog';
	import * as Tabs from '@slyng/ui/tabs';
	import { listThreads } from '@slyng/app-core/stores/threads.svelte';
	import { THREAD_QUIET_DAYS, type Thread } from '@slyng/types';
	import { toast } from 'svelte-sonner';

	const {
		channelId,
		href,
		onClose
	}: { channelId: string; href: (threadId: string) => string; onClose: () => void } = $props();

	let tab = $state('active');
	let items = $state<Thread[]>([]);
	let total = $state(0);
	let loading = $state(true);

	async function load(which: string, offset = 0) {
		loading = true;
		try {
			const page = await listThreads(channelId, which === 'archived', offset);
			if (which !== tab) return;
			items = offset ? [...items, ...page.items] : page.items;
			total = page.total;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load threads");
		}
		loading = false;
	}

	$effect(() => {
		items = [];
		void load(tab);
	});
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="flex max-h-[80dvh] flex-col sm:max-w-lg">
		<Dialog.Header>
			<Dialog.Title>Threads</Dialog.Title>
			<Dialog.Description>
				Start one from any message. After {THREAD_QUIET_DAYS} days without a message, a thread is archived.
			</Dialog.Description>
		</Dialog.Header>
		<Tabs.Root bind:value={tab}>
			<Tabs.List>
				<Tabs.Trigger value="active">Active</Tabs.Trigger>
				<Tabs.Trigger value="archived">Archived</Tabs.Trigger>
			</Tabs.List>
		</Tabs.Root>
		<ul class="min-h-24 overflow-y-auto">
			{#each items as thread (thread.id)}
				<li>
					<a
						href={href(thread.id)}
						onclick={onClose}
						class="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-muted"
					>
						<span class="min-w-0 flex-1 truncate text-sm font-medium">{thread.name}</span>
						<span class="shrink-0 text-xs text-muted-foreground">
							{thread.message_count}
							{thread.message_count === 1 ? 'message' : 'messages'}
						</span>
					</a>
				</li>
			{:else}
				<li class="px-2 py-4 text-sm text-muted-foreground">
					{loading ? 'Loading…' : `No ${tab} threads.`}
				</li>
			{/each}
		</ul>
		{#if items.length < total}
			<Button variant="outline" disabled={loading} onclick={() => load(tab, items.length)}>
				Show more
			</Button>
		{/if}
	</Dialog.Content>
</Dialog.Root>
