<script lang="ts">
	import { ExternalLink, Loader2 } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { buttonVariants } from '@slyng/ui/button';
	import { interact, NO_ANSWER } from '@slyng/app-core/stores/interactions.svelte';
	import type { Component, ComponentRow } from '@slyng/app-core/stores/messages.svelte';
	import { cn } from '../../utils.js';
	import MessageSelect from './message-select.svelte';
	import SafeLink from './safe-link.svelte';

	const {
		channelId,
		messageId,
		rows,
		disabled = false
	}: {
		channelId: string;
		messageId: string;
		rows: ComponentRow[];
		disabled?: boolean;
	} = $props();

	/** The one waiting for the bot. */
	let busy = $state<string | null>(null);

	async function use(custom_id: string | undefined, values: string[] = []): Promise<boolean> {
		if (busy !== null || !custom_id) return false;
		busy = custom_id;
		try {
			await interact(
				channelId,
				{ type: 'component', message_id: messageId, custom_id, values },
				(state) => void (state === 'failed' && toast.error(NO_ANSWER))
			);
			return true;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Something went wrong');
			return false;
		} finally {
			busy = null;
		}
	}

	const VARIANTS = { primary: 'default', danger: 'destructive', link: 'outline' } as const;
	const look = (c: Component) =>
		cn(
			buttonVariants({ variant: VARIANTS[c.style as keyof typeof VARIANTS] ?? 'secondary' }),
			'relative h-auto min-h-9 max-w-full px-3 py-1.5 whitespace-normal [overflow-wrap:anywhere] tap:min-h-11',
			c.style === 'success' && 'bg-green-700 text-white hover:bg-green-800'
		);
</script>

<div class="mt-1.5 space-y-1.5">
	{#each rows as row, r (r)}
		<div class="flex flex-wrap gap-1.5">
			{#each row.components as c, i (c.custom_id ?? i)}
				{#if c.type === 'select' && c.custom_id}
					<MessageSelect
						menu={c}
						{disabled}
						busy={busy === c.custom_id}
						onChoose={(values) => use(c.custom_id, values)}
					/>
				{:else if c.type === 'button' && c.style === 'link'}
					{#if /^https?:\/\//i.test(c.url ?? '')}
						<SafeLink href={c.url!} class={look(c)}>
							{#if c.emoji}<span>{c.emoji}</span>{/if}
							{c.label ?? ''}
							<ExternalLink class="h-3.5 w-3.5" aria-label="Opens a website" />
						</SafeLink>
					{/if}
				{:else if c.type === 'button'}
					{@const waiting = busy !== null && busy === c.custom_id}
					<!-- Not `disabled` while it waits: that would drop the keyboard focus. -->
					<button
						type="button"
						class={look(c)}
						disabled={disabled || c.disabled}
						aria-disabled={busy !== null}
						aria-busy={waiting}
						onclick={() => use(c.custom_id)}
					>
						<span class="flex min-w-0 items-center gap-2 {waiting ? 'opacity-0' : ''}">
							{#if c.emoji}<span class="shrink-0">{c.emoji}</span>{/if}
							{#if c.label}<span class="min-w-0">{c.label}</span>{/if}
						</span>
						{#if waiting}
							<Loader2 class="absolute inset-0 m-auto h-4 w-4 animate-spin" />
						{/if}
					</button>
				{/if}
			{/each}
		</div>
	{/each}
</div>
