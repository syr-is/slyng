<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import {
		CONTENT_KINDS,
		MessageFiltersSchema,
		NO_MESSAGE_FILTERS,
		type MessageFilters
	} from '@slyng/types';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { KIND_LABELS, type SearchChannel, type SearchPerson } from './places';

	/** Every filter of a search in one place. Nothing changes until it is applied. */
	const {
		filters,
		people,
		channels,
		onApply,
		onClose
	}: {
		filters: MessageFilters;
		people: SearchPerson[];
		/** Only in a server. */
		channels?: SearchChannel[];
		onApply: (filters: MessageFilters) => void;
		onClose: () => void;
	} = $props();

	const form = superForm(
		// svelte-ignore state_referenced_locally
		defaults($state.snapshot(filters) as MessageFilters, zod4(MessageFiltersSchema)),
		{
			SPA: true,
			dataType: 'json',
			validators: zod4Client(MessageFiltersSchema),
			onUpdate: ({ form: f }) => {
				if (!f.valid) return;
				onApply(f.data);
				onClose();
			}
		}
	);
	const { form: data, enhance } = form;

	const AUTHORS = [
		{ value: 'anyone', label: 'Anyone' },
		{ value: 'people', label: 'People' },
		{ value: 'bots', label: 'Bots' }
	] as const;

	const personItems = $derived(people.map(({ did, name }) => ({ id: did, name })));
	const words = $state({ senders: '', channels: '', mentions: '' });
	type ListName = keyof typeof words;
	const toggle = (field: ListName, id: string) =>
		($data[field] = $data[field].includes(id)
			? $data[field].filter((other) => other !== id)
			: [...$data[field], id]);
	const DATE = '[color-scheme:light] dark:[color-scheme:dark]';
</script>

{#snippet picker(
	field: ListName,
	title: string,
	items: { id: string; name: string }[],
	max: number
)}
	{@const wanted = words[field].trim().toLowerCase()}
	<details class="rounded-md border border-border" open={!!$data[field].length}>
		<summary
			class="flex cursor-pointer items-center justify-between px-3 py-2.5 text-sm font-medium"
		>
			{title}
			<span class="text-xs font-normal text-muted-foreground">
				{$data[field].length ? `${$data[field].length} chosen` : 'Any'}
			</span>
		</summary>
		<div class="space-y-2 border-t border-border p-2">
			{#if items.length > 8}
				<Input bind:value={words[field]} placeholder="Search" aria-label="Search: {title}" />
			{/if}
			<ul class="max-h-44 overflow-y-auto">
				{#each items
					.filter((i) => i.name.toLowerCase().includes(wanted))
					.slice(0, 50) as { id, name } (id)}
					{@const chosen = $data[field].includes(id)}
					<li>
						<label class="flex items-center gap-2 rounded px-1 py-2 text-sm hover:bg-accent">
							<input
								type="checkbox"
								class="h-4 w-4 shrink-0 accent-primary"
								checked={chosen}
								disabled={!chosen && $data[field].length >= max}
								onchange={() => toggle(field, id)}
							/>
							<span class="truncate">{name}</span>
						</label>
					</li>
				{:else}
					<li class="px-1 py-2 text-sm text-muted-foreground">Nothing matches.</li>
				{/each}
			</ul>
		</div>
	</details>
{/snippet}

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Filters</Dialog.Title>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			<fieldset>
				<legend class="mb-2 text-sm font-medium">Has any of these</legend>
				<div class="flex flex-wrap gap-2">
					{#each CONTENT_KINDS as kind (kind)}
						<label
							class="flex cursor-pointer items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-sm has-checked:border-primary has-checked:bg-primary/10"
						>
							<input type="checkbox" class="accent-primary" value={kind} bind:group={$data.has} />
							{KIND_LABELS[kind]}
						</label>
					{/each}
				</div>
			</fieldset>

			<div class="space-y-2">
				{@render picker('senders', 'From', personItems, 25)}
				{#if channels}
					{@render picker('channels', 'In', channels, 50)}
					{@render picker('mentions', 'Mentions', personItems, 25)}
				{/if}
			</div>

			{#if channels}
				<fieldset>
					<legend class="mb-2 text-sm font-medium">Written by</legend>
					<div class="flex flex-wrap gap-4">
						{#each AUTHORS as { value, label } (value)}
							<label class="flex items-center gap-2 text-sm">
								<input type="radio" class="accent-primary" {value} bind:group={$data.author} />
								{label}
							</label>
						{/each}
					</div>
				</fieldset>
			{/if}

			<div class="grid gap-3 sm:grid-cols-2">
				<Form.Field {form} name="since">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>From this day on</Form.Label>
							<Input {...props} type="date" class={DATE} bind:value={$data.since} />
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
				<Form.Field {form} name="until">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Up to this day</Form.Label>
							<Input {...props} type="date" class={DATE} bind:value={$data.until} />
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			</div>

			{#if channels}
				<label class="flex items-center gap-2 text-sm">
					<input type="checkbox" class="h-4 w-4 accent-primary" bind:checked={$data.pinned} />
					Only pinned messages
				</label>
			{/if}

			<Dialog.Footer>
				<Button
					type="button"
					variant="outline"
					onclick={() => ($data = structuredClone(NO_MESSAGE_FILTERS))}
				>
					Clear all
				</Button>
				<Form.Button>Show results</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
