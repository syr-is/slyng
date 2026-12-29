<script lang="ts">
	import { Popover } from 'bits-ui';
	import { Button } from '@slyng/ui/button';
	import { endPoll, pollVoters, votePoll } from '@slyng/app-core/polls';
	import { createCountdown } from '@slyng/app-core/stores/countdown.svelte';
	import { getMembers } from '@slyng/app-core/stores/members.svelte';
	import { displayName, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import type { Poll, PollResults, PollVoter } from '@slyng/types';
	import { Check } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';

	const {
		channelId,
		messageId,
		poll,
		results,
		mine = [],
		canEnd
	}: {
		channelId: string;
		messageId: string;
		poll: Poll;
		results?: PollResults;
		mine?: string[];
		canEnd: boolean;
	} = $props();

	const members = getMembers();
	const left = createCountdown(() => new Date(poll.ends_at).getTime());
	const open = $derived(left.seconds > 0);
	const voters = $derived(results?.voters ?? 0);
	const countOf = (option: string) => results?.counts.find((c) => c.option === option)?.count ?? 0;

	const timeLeft = $derived.by(() => {
		const s = left.seconds;
		if (s <= 0) return 'Ended';
		if (s < 60) return `${s}s left`;
		if (s < 3600) return `${Math.ceil(s / 60)} min left`;
		if (s < 172_800) return `${Math.ceil(s / 3600)} h left`;
		return `${Math.ceil(s / 86_400)} days left`;
	});

	let busy = $state(false);
	async function attempt(action: () => Promise<unknown>) {
		if (busy) return;
		busy = true;
		try {
			await action();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Something went wrong');
		}
		busy = false;
	}

	function pick(option: string) {
		const next = mine.includes(option)
			? mine.filter((o) => o !== option)
			: poll.multiple
				? [...mine, option]
				: [option];
		return attempt(() => votePoll(channelId, messageId, next));
	}

	let shown = $state<{ option: string; items: PollVoter[]; total: number } | null>(null);
	const loadVoters = (option: string) =>
		attempt(async () => {
			const before = shown?.option === option ? shown.items : [];
			const page = await pollVoters(channelId, messageId, option, before.length);
			shown = { option, items: [...before, ...page.items], total: page.total };
		});
	function nameOf(did: string) {
		const instance = members.list.find((m) => m.user_id === did)?.syr_instance_url;
		return displayName(resolveProfile(did, instance), did);
	}
</script>

<section
	class="mt-1 w-full max-w-md rounded-lg border border-border bg-card p-3"
	aria-label="Poll: {poll.question}"
>
	<p class="break-words text-sm font-medium">{poll.question}</p>
	<p class="mt-0.5 text-xs text-muted-foreground">
		{poll.multiple ? 'Pick any number' : 'Pick one'} ·
		{poll.anonymous ? 'Votes are anonymous' : 'Everyone can see who voted for what'}
	</p>

	<div class="mt-2 space-y-1.5">
		{#each poll.options as option (option.id)}
			{@const count = countOf(option.id)}
			{@const share = voters ? Math.round((count / voters) * 100) : 0}
			{@const chosen = mine.includes(option.id)}
			<div class="flex items-center gap-2">
				<button
					type="button"
					disabled={!open || busy}
					onclick={() => pick(option.id)}
					aria-pressed={chosen}
					class="relative flex min-h-9 min-w-0 flex-1 items-center gap-2 overflow-hidden rounded-md border px-3 py-1.5 text-left text-sm transition-colors enabled:hover:bg-accent {chosen
						? 'border-primary'
						: 'border-border'}"
				>
					<span
						class="absolute inset-y-0 left-0 bg-primary/10 transition-[width] duration-300 motion-reduce:transition-none"
						style="width: {share}%"
						aria-hidden="true"
					></span>
					<span class="relative min-w-0 flex-1 break-words">{option.text}</span>
					{#if chosen}<Check class="relative h-4 w-4 shrink-0" aria-hidden="true" />{/if}
					<span class="relative shrink-0 text-xs tabular-nums text-muted-foreground">{share}%</span>
				</button>
				{#if poll.anonymous || count === 0}
					<span class="w-6 text-center text-xs tabular-nums text-muted-foreground">{count}</span>
				{:else}
					<Popover.Root
						onOpenChange={(isOpen) => isOpen && ((shown = null), loadVoters(option.id))}
					>
						<Popover.Trigger
							class="w-6 rounded text-center text-xs tabular-nums text-muted-foreground underline-offset-2 hover:underline"
							aria-label="See who picked {option.text} ({count})"
						>
							{count}
						</Popover.Trigger>
						<Popover.Portal>
							<Popover.Content
								side="top"
								sideOffset={6}
								class="z-50 max-h-60 w-52 overflow-y-auto rounded-md border border-border bg-popover p-2 text-sm text-popover-foreground shadow-md"
							>
								{#if shown?.option === option.id}
									<ul class="space-y-1">
										{#each shown.items as voter (voter.user_id)}
											<li class="truncate">{nameOf(voter.user_id)}</li>
										{/each}
									</ul>
									{#if shown.items.length < shown.total}
										<Button size="sm" variant="ghost" onclick={() => loadVoters(option.id)}>
											Show more
										</Button>
									{/if}
								{/if}
							</Popover.Content>
						</Popover.Portal>
					</Popover.Root>
				{/if}
			</div>
		{/each}
	</div>

	<div class="mt-2 flex items-center justify-between text-xs text-muted-foreground">
		<span class="tabular-nums"
			>{voters} {voters === 1 ? 'person' : 'people'} voted · {timeLeft}</span
		>
		{#if canEnd && open}
			<button
				type="button"
				disabled={busy}
				onclick={() => attempt(() => endPoll(channelId, messageId))}
				class="underline-offset-2 hover:text-foreground hover:underline"
			>
				End now
			</button>
		{/if}
	</div>
</section>
