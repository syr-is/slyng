<script lang="ts">
	import { Select } from 'bits-ui';
	import { Check, ChevronDown, Loader2 } from '@lucide/svelte';
	import { Button } from '@slyng/ui/button';
	import type { Component } from '@slyng/app-core/stores/messages.svelte';

	const {
		menu,
		disabled = false,
		busy = false,
		onChoose
	}: {
		menu: Component;
		disabled?: boolean;
		busy?: boolean;
		/** Resolves to whether the bot took it. */
		onChoose: (values: string[]) => Promise<boolean>;
	} = $props();

	const options = $derived(menu.options ?? []);
	const least = $derived(menu.min_values ?? 1);
	const most = $derived(Math.min(menu.max_values ?? 1, options.length));
	const many = $derived(most > 1);

	// Compared as text: messages are new objects each time anything in the channel changes.
	const given = $derived(
		JSON.stringify(options.filter((o) => o.selected).map((o) => o.value))
	);
	let sent = $derived<string[]>(JSON.parse(given));
	let picked = $derived<string[]>(sent);
	const unsent = $derived(many && [...picked].sort().join('\n') !== [...sent].sort().join('\n'));
	const label = $derived(
		options
			.filter((o) => picked.includes(o.value))
			.map((o) => [o.emoji, o.label].filter(Boolean).join(' '))
			.join(', ')
	);
	const placeholder = $derived(menu.placeholder || (many ? 'Choose some' : 'Choose one'));

	async function send(values: string[]) {
		const before = sent;
		picked = values;
		if (await onChoose(values)) sent = values;
		// Several can be sent again as they are. For one, choosing it is what sends it.
		else if (!many) picked = before;
	}
	const root = $derived(
		many
			? {
					type: 'multiple' as const,
					value: picked,
					onValueChange: (values: string[]) => {
						if (values.length <= most) picked = values;
					}
				}
			: {
					type: 'single' as const,
					value: picked[0] ?? '',
					allowDeselect: least === 0,
					onValueChange: (value: string) => void send(value ? [value] : [])
				}
	);
</script>

<div class="flex w-full max-w-md flex-wrap items-center gap-2">
	<Select.Root {...root} disabled={disabled || menu.disabled || busy}>
		<Select.Trigger
			aria-label={label ? `${placeholder}: ${label}` : placeholder}
			aria-busy={busy}
			class="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-background px-3 text-left text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 data-disabled:cursor-not-allowed data-disabled:opacity-60 tap:h-11"
		>
			<span class="min-w-0 flex-1 truncate {label ? '' : 'text-muted-foreground'}">
				{label || placeholder}
			</span>
			{#if busy}
				<Loader2 class="h-4 w-4 shrink-0 animate-spin" />
			{:else}
				<ChevronDown class="h-4 w-4 shrink-0 text-muted-foreground" />
			{/if}
		</Select.Trigger>
		<Select.Portal>
			<Select.Content
				sideOffset={4}
				collisionPadding={8}
				class="z-50 max-h-[min(20rem,var(--bits-select-content-available-height))] w-[var(--bits-select-anchor-width)] min-w-48 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md outline-none"
			>
				<Select.Viewport>
					{#each options as option (option.value)}
						<Select.Item
							value={option.value}
							label={option.label}
							disabled={many && picked.length >= most && !picked.includes(option.value)}
							class="flex min-h-9 cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm outline-none data-disabled:cursor-not-allowed data-disabled:opacity-50 data-highlighted:bg-accent data-highlighted:text-accent-foreground tap:min-h-11"
						>
							{#if option.emoji}<span class="shrink-0" aria-hidden="true">{option.emoji}</span>{/if}
							<span class="min-w-0 flex-1">
								<span class="block break-words">{option.label}</span>
								{#if option.description}
									<span class="block text-xs break-words text-muted-foreground">
										{option.description}
									</span>
								{/if}
							</span>
							{#if picked.includes(option.value)}
								<Check class="h-4 w-4 shrink-0" aria-hidden="true" />
							{/if}
						</Select.Item>
					{/each}
				</Select.Viewport>
			</Select.Content>
		</Select.Portal>
	</Select.Root>
	{#if unsent}
		<Button
			size="sm"
			class="h-9 tap:h-11"
			disabled={disabled || busy || picked.length < least}
			onclick={() => send(picked)}
		>
			{picked.length < least ? `Choose at least ${least}` : 'Send'}
		</Button>
	{/if}
</div>
