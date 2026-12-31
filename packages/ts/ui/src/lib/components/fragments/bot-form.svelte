<script lang="ts">
	import { untrack } from 'svelte';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { z } from 'zod';
	import type { FormField } from '@slyng/types';
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import {
		botProfile,
		interact,
		NO_ANSWER,
		type OpenForm
	} from '@slyng/app-core/stores/interactions.svelte';
	import { displayName } from '@slyng/app-core/stores/profiles.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { toast } from 'svelte-sonner';

	const { open, onClose }: { open: OpenForm; onClose: () => void } = $props();

	const { id, channelId, form: asked, botDid } = untrack(() => $state.snapshot(open));
	const profile = $derived(botProfile(botDid));
	const bot = $derived(displayName(profile, botDid));

	const MOST = 4000;
	function rule({ required, min_length = 0, max_length = MOST }: FormField) {
		return z
			.string()
			.max(max_length, `Use up to ${max_length} characters`)
			.refine((v) => !required || v.trim(), 'Fill this in')
			.refine((v) => !v || v.length >= min_length, `Use at least ${min_length} characters`);
	}
	// The bot's own ids could mean something in a path, so fields go by number here.
	const keyed = asked.fields.map((field, i) => ({ field, key: `f${i}` }));
	const schema = z.object(Object.fromEntries(keyed.map(({ field, key }) => [key, rule(field)])));

	let failure = $state<string | null>(null);
	const form = superForm(
		defaults(
			Object.fromEntries(keyed.map(({ field, key }) => [key, field.value ?? ''])),
			zod4(schema)
		),
		{
			id: `bot-form-${id}`,
			SPA: true,
			dataType: 'json',
			// What was written has to be there still if the bot didn't answer.
			resetForm: false,
			validators: zod4Client(schema),
			onUpdate: async ({ form: f }) => {
				if (!f.valid) return;
				failure = null;
				try {
					const fields = Object.fromEntries(
						keyed.map(({ field, key }) => [field.custom_id, f.data[key]])
					);
					const answer = await interact(
						channelId,
						{ type: 'form', interaction_id: id, fields },
						(state) => void (state === 'failed' && toast.error(NO_ANSWER))
					);
					// Another form takes this one's place.
					if (answer.status !== 'form') onClose();
				} catch (err) {
					failure = err instanceof Error ? err.message : 'Something went wrong';
				}
			}
		}
	);
	const { form: data, enhance, submitting } = form;
</script>

<Dialog.Root open onOpenChange={(isOpen) => !isOpen && onClose()}>
	<Dialog.Content
		class="max-h-[90dvh] overflow-y-auto sm:max-w-md"
		interactOutsideBehavior="ignore"
	>
		<Dialog.Header>
			<Dialog.Title class="pr-6 break-words">{asked.title}</Dialog.Title>
			<Dialog.Description class="flex items-start gap-2 text-left">
				<Avatar.Root class="h-5 w-5 shrink-0">
					{#if profile.avatar_url}<Avatar.Image src={proxied(profile.avatar_url)} alt="" />{/if}
					<Avatar.Fallback class="text-[9px]">{bot.slice(0, 2).toUpperCase()}</Avatar.Fallback>
				</Avatar.Root>
				<span class="min-w-0 break-words">
					This goes to <span class="font-medium text-foreground">{bot}</span>, a bot. Never enter
					passwords here.
				</span>
			</Dialog.Description>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			{#each keyed as { field, key } (key)}
				<Form.Field {form} name={key}>
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label class="break-words">
								{field.label}
								{#if !field.required}
									<span class="font-normal text-muted-foreground">(optional)</span>
								{/if}
							</Form.Label>
							{#if field.style === 'paragraph'}
								<textarea
									{...props}
									bind:value={$data[key]}
									placeholder={field.placeholder}
									maxlength={field.max_length ?? MOST}
									rows={4}
									class="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive md:text-sm dark:bg-input/30"
								></textarea>
							{:else}
								<Input
									{...props}
									bind:value={$data[key]}
									placeholder={field.placeholder}
									maxlength={field.max_length ?? MOST}
									autocomplete="off"
								/>
							{/if}
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			{/each}

			<p class="text-sm text-destructive empty:hidden" role="alert">{failure ?? ''}</p>
			<Dialog.Footer>
				<Button type="button" variant="outline" onclick={onClose}>Cancel</Button>
				<Form.Button disabled={$submitting}>
					{$submitting ? 'Waiting…' : failure ? 'Try again' : 'Send'}
				</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
