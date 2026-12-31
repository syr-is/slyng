<script lang="ts">
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { Loader2, Plus, Send, X } from '@lucide/svelte';
	import type { ValueOption } from '@slyng/types';
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { getConversations } from '@slyng/app-core/stores/conversations.svelte';
	import {
		botProfile,
		readOptions,
		runCommand,
		suggestValues,
		type CommandEntry,
		type OptionValues
	} from '@slyng/app-core/stores/interactions.svelte';
	import { getMembers } from '@slyng/app-core/stores/members.svelte';
	import { displayName, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import { getRoles } from '@slyng/app-core/stores/roles.svelte';
	import { getServerState } from '@slyng/app-core/stores/servers.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import OptionPicker, { type PickerItem } from './option-picker.svelte';

	const {
		channelId,
		entry,
		initial = {},
		onSent,
		onCancel
	}: {
		channelId: string;
		entry: CommandEntry;
		initial?: OptionValues;
		onSent: () => void;
		onCancel: () => void;
	} = $props();

	const uid = $props.id();
	const SUGGEST_DELAY_MS = 300;
	const MAX_SHOWN = 25;

	let values = $state<OptionValues>(untrack(() => ({ ...initial })));
	let added = $state(untrack(() => Object.keys(initial)));
	let tried = $state(false);
	const errors = $derived(tried ? readOptions(entry, values).errors : {});
	let failure = $state<string | null>(null);
	let busy = $state(false);
	let root = $state<HTMLDivElement>();

	const profile = $derived(botProfile(entry.bot_did));
	const botName = $derived(displayName(profile, entry.bot_did));
	const shown = $derived(entry.options.filter((o) => o.required || added.includes(o.name)));
	const more = $derived(entry.options.filter((o) => !shown.includes(o)));
	const fieldId = (o: ValueOption) => `${uid}-${o.name}`;

	let gone = false;
	onDestroy(() => (gone = true));
	onMount(() => focusFirst());

	function focusFirst(names?: string[]) {
		const option = shown.find((o) => !names || names.includes(o.name));
		const target = option
			? document.getElementById(fieldId(option))
			: root?.querySelector<HTMLElement>('[data-send]');
		target?.focus();
	}

	async function add(option: ValueOption) {
		added = [...added, option.name];
		await tick();
		document.getElementById(fieldId(option))?.focus();
	}
	function drop(option: ValueOption) {
		added = added.filter((name) => name !== option.name);
		delete values[option.name];
		focusFirst();
	}

	async function run() {
		if (busy) return;
		failure = null;
		tried = true;
		const wrong = Object.keys(errors);
		if (wrong.length) {
			added = [...new Set([...added, ...wrong])];
			await tick();
			return focusFirst(wrong);
		}
		busy = true;
		try {
			await runCommand(channelId, entry, values);
			if (!gone) onSent();
		} catch (err) {
			failure = err instanceof Error ? err.message : 'Something went wrong';
		}
		busy = false;
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.isComposing || e.defaultPrevented) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			onCancel();
		} else if (e.key === 'Enter' && !(e.target as HTMLElement).closest('button')) {
			e.preventDefault();
			void run();
		}
	}

	const auth = getAuth();
	const members = getMembers();
	const roles = getRoles();
	const server = getServerState();
	const conversations = getConversations();

	function people(): { did: string; instance?: string | null; nickname?: unknown }[] {
		if (members.list.length) {
			return members.list.map((m) => ({
				did: m.user_id,
				instance: m.syr_instance_url,
				nickname: m.nickname
			}));
		}
		const talk = conversations.find(channelId);
		const me = { did: auth.identity?.did ?? '', instance: auth.identity?.syr_instance_url };
		if (talk?.other_user_id) {
			return [{ did: talk.other_user_id, instance: talk.other_user_instance_url }, me];
		}
		return (talk?.participants ?? []).map((p) => ({ did: p.user_id, instance: p.instance_url }));
	}

	function candidates(type: ValueOption['type']): PickerItem[] {
		if (type === 'role') {
			return roles.list.map((r) => ({ value: r.id, label: r.name, color: r.color }));
		}
		if (type === 'channel') {
			return server.channels.map((c) => ({ value: c.id, label: `#${c.name ?? 'channel'}` }));
		}
		return people().map(({ did, instance, nickname }) => {
			const person = resolveProfile(did, instance ?? undefined);
			return {
				value: did,
				label: typeof nickname === 'string' && nickname ? nickname : displayName(person, did),
				avatarUrl: proxied(person.avatar_url)
			};
		});
	}

	function searchFor(option: ValueOption) {
		if (option.autocomplete) {
			return async (text: string) =>
				(
					await suggestValues(channelId, entry, { ...values, [option.name]: text }, option.name)
				).map((c) => ({ value: c.value, label: c.name }));
		}
		return (text: string) => {
			const query = text.trim().toLowerCase().replace(/^[@#]/, '');
			const start = (item: PickerItem) =>
				item.label.replace(/^#/, '').toLowerCase().startsWith(query) ? 0 : 1;
			return candidates(option.type)
				.filter((item) => item.label.toLowerCase().includes(query))
				.sort((a, b) => start(a) - start(b) || a.label.localeCompare(b.label))
				.slice(0, MAX_SHOWN);
		};
	}

	/** Phones leave the minus sign off their number pads. */
	function inputMode({ type, min }: ValueOption) {
		if (min === undefined || min < 0) return undefined;
		return type === 'integer' ? 'numeric' : type === 'number' ? 'decimal' : undefined;
	}

	function limits({ type, min, max, choices }: ValueOption): string {
		if (choices.length || (min === undefined && max === undefined)) return '';
		if (!['string', 'integer', 'number'].includes(type)) return '';
		const unit = type === 'string' ? ' characters' : '';
		if (max === undefined) return `${min} or more${unit}`;
		if (min === undefined) return `Up to ${max}${unit}`;
		return `${min} to ${max}${unit}`;
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	bind:this={root}
	role="group"
	aria-label="Command /{entry.name}"
	aria-busy={busy}
	class="flex min-h-0 flex-col rounded-lg bg-muted/40"
	{onkeydown}
	onfocusin={(e) =>
		(e.target as HTMLElement).closest('[data-field]')?.scrollIntoView({ block: 'nearest' })}
>
	<div class="flex items-center gap-2 px-3 pt-2">
		<Avatar.Root class="h-6 w-6 shrink-0">
			{#if profile.avatar_url}<Avatar.Image src={proxied(profile.avatar_url)} alt="" />{/if}
			<Avatar.Fallback class="text-[9px]">{botName.slice(0, 2).toUpperCase()}</Avatar.Fallback>
		</Avatar.Root>
		<p class="min-w-0 flex-1 truncate text-sm">
			<span class="font-medium">/{entry.name}</span>
			<span class="text-xs text-muted-foreground">{botName} · {entry.description}</span>
		</p>
	</div>

	<div class="min-h-0 space-y-2 overflow-y-auto px-3 py-2">
		{#if shown.length}
			<div class="grid gap-x-3 gap-y-2 sm:grid-cols-2">
				{#each shown as option (option.name)}
					{@const id = fieldId(option)}
					{@const error = errors[option.name]}
					{@const hint = [option.description, limits(option)].filter(Boolean).join(' · ')}
					<div class="min-w-0" data-field>
						<div class="flex min-h-6 items-center justify-between gap-2">
							<label for={id} id="{id}-label" class="truncate text-xs font-medium">
								{option.name}
								{#if !option.required}
									<span class="font-normal text-muted-foreground">(optional)</span>
								{/if}
							</label>
							{#if !option.required}
								<button
									type="button"
									onclick={() => drop(option)}
									aria-label="Remove {option.name}"
									class="rounded p-1 text-muted-foreground hover:text-foreground tap:p-2"
								>
									<X class="h-3.5 w-3.5" />
								</button>
							{/if}
						</div>
						{#if option.choices.length && !option.autocomplete}
							<select
								{id}
								bind:value={values[option.name]}
								aria-required={option.required}
								aria-invalid={error ? 'true' : undefined}
								aria-describedby="{id}-hint"
								class="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-base shadow-xs aria-invalid:border-destructive md:text-sm"
							>
								<option value={undefined}>Choose…</option>
								{#each option.choices as choice (choice.value)}
									<option value={choice.value}>{choice.name}</option>
								{/each}
							</select>
						{:else if option.type === 'boolean'}
							<div
								role="radiogroup"
								aria-labelledby="{id}-label"
								aria-describedby="{id}-hint"
								class="flex h-9 items-center gap-1 rounded-md border bg-background p-0.5 {error
									? 'border-destructive'
									: 'border-input'}"
							>
								{#each [true, false] as answer (answer)}
									<label
										class="flex h-full flex-1 cursor-pointer items-center justify-center rounded text-sm has-checked:bg-accent has-checked:font-medium has-focus-visible:ring-2 has-focus-visible:ring-ring"
									>
										<input
											type="radio"
											class="sr-only"
											id={answer ? id : undefined}
											name={id}
											value={answer}
											bind:group={values[option.name]}
										/>
										{answer ? 'Yes' : 'No'}
									</label>
								{/each}
							</div>
						{:else if option.autocomplete || ['user', 'channel', 'role'].includes(option.type)}
							<OptionPicker
								{id}
								bind:value={values[option.name]}
								search={searchFor(option)}
								free={option.autocomplete}
								delay={option.autocomplete ? SUGGEST_DELAY_MS : 0}
								invalid={!!error}
								describedby="{id}-hint"
							/>
						{:else}
							<Input
								{id}
								bind:value={values[option.name]}
								inputmode={inputMode(option)}
								autocomplete="off"
								enterkeyhint="send"
								aria-required={option.required}
								aria-invalid={error ? 'true' : undefined}
								aria-describedby="{id}-hint"
							/>
						{/if}
						<p
							id="{id}-hint"
							class="mt-0.5 text-xs break-words {error
								? 'text-destructive'
								: 'text-muted-foreground'}"
						>
							{error ?? hint}
						</p>
					</div>
				{/each}
			</div>
		{/if}
		{#if more.length}
			<div class="flex flex-wrap gap-1.5" role="group" aria-label="More options">
				{#each more as option (option.name)}
					<button
						type="button"
						onclick={() => add(option)}
						aria-label="Add {option.name}: {option.description}"
						class="inline-flex min-h-7 max-w-full items-center gap-1 rounded-full border border-border px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground tap:min-h-10"
					>
						<Plus class="h-3 w-3 shrink-0" />
						<span class="truncate">{option.name}</span>
					</button>
				{/each}
			</div>
		{/if}
	</div>

	<div class="flex items-center justify-end gap-2 px-3 pb-2">
		<p class="min-w-0 flex-1 text-xs text-destructive" role="alert">{failure ?? ''}</p>
		<Button size="sm" variant="ghost" class="tap:h-11" onclick={onCancel}>Cancel</Button>
		<Button size="sm" class="tap:h-11" data-send onclick={run} aria-disabled={busy}>
			{#if busy}
				<Loader2 class="h-4 w-4 animate-spin" />
				Waiting…
			{:else}
				<Send class="h-4 w-4" />
				{failure ? 'Try again' : 'Send'}
			{/if}
		</Button>
	</div>
</div>
