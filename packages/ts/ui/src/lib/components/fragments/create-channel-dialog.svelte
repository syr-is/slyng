<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import * as Form from '@slyng/ui/form';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { z } from 'zod';
	import { CreateChannelInputSchema, type DashboardChoice } from '@slyng/types';
	import { listDashboardChoices } from '@slyng/app-core/stores/dashboards.svelte';
	import { toast } from 'svelte-sonner';

	const {
		open,
		serverId,
		onClose,
		onCreate
	}: {
		open: boolean;
		serverId: string;
		onClose: () => void;
		onCreate: (name: string, type: string, botDid?: string) => void;
	} = $props();

	// Generated `CreateChannelInputSchema` covers `{ name, type?, category_id? }`.
	// Layer a `name.min(1).max(100)` constraint on top of the generated
	// shape — Rust models the field as `String` (no length cap), and a
	// 100-char ceiling matches the Server / Channel name caps used
	// elsewhere in the codebase.
	const Schema = CreateChannelInputSchema.extend({
		name: z.string().min(1, 'Channel name is required').max(100),
		type: z.enum(['text', 'voice', 'dashboard']).default('text'),
		bot_did: z.string().optional()
	}).refine((c) => c.type !== 'dashboard' || c.bot_did, {
		path: ['bot_did'],
		error: 'Choose a dashboard'
	});

	const form = superForm(defaults({ type: 'text' as const }, zod4(Schema)), {
		SPA: true,
		validators: zod4Client(Schema),
		onUpdate: ({ form: f }) => {
			if (!f.valid) return;
			const { type, bot_did } = f.data;
			onCreate(f.data.name.trim(), type, type === 'dashboard' ? bot_did : undefined);
			f.data.name = '';
			f.data.type = 'text';
			f.data.bot_did = undefined;
			onClose();
		}
	});
	const { form: formData, enhance } = form;

	/** Bots here that have a dashboard. Null until they are asked for. */
	let choices = $state<DashboardChoice[] | null>(null);
	async function chooseDashboard() {
		$formData.type = 'dashboard';
		choices = null;
		try {
			choices = await listDashboardChoices(serverId);
			$formData.bot_did = choices[0]?.bot_did;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load the dashboards");
			$formData.type = 'text';
		}
	}
</script>

<Dialog.Root {open} onOpenChange={(v) => { if (!v) onClose(); }}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Create Channel</Dialog.Title>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4 py-4">
			<div class="flex gap-2">
				<button
					type="button"
					onclick={() => ($formData.type = 'text')}
					class="flex-1 rounded-md border px-3 py-2 text-sm transition-colors
						{$formData.type === 'text' ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'}"
				>
					# Text
				</button>
				<button
					type="button"
					onclick={() => ($formData.type = 'voice')}
					class="flex-1 rounded-md border px-3 py-2 text-sm transition-colors
						{$formData.type === 'voice' ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'}"
				>
					🔊 Voice
				</button>
				<button
					type="button"
					onclick={chooseDashboard}
					class="flex-1 rounded-md border px-3 py-2 text-sm transition-colors
						{$formData.type === 'dashboard' ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'}"
				>
					Dashboard
				</button>
			</div>
			{#if $formData.type === 'dashboard'}
				{#if choices?.length === 0}
					<p class="text-sm text-muted-foreground">
						No bot in this server has a dashboard for channels.
					</p>
				{:else if choices}
					<Form.Field {form} name="bot_did">
						<Form.Control>
							{#snippet children({ props })}
								<Form.Label>What it shows</Form.Label>
								<select
									{...props}
									bind:value={$formData.bot_did}
									class="h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none tap:h-11"
								>
									{#each choices as choice (choice.bot_did)}
										<option value={choice.bot_did}>{choice.name} by {choice.bot_name}</option>
									{/each}
								</select>
							{/snippet}
						</Form.Control>
						<Form.FieldErrors />
					</Form.Field>
				{/if}
			{/if}
			<Form.Field {form} name="name">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Channel Name</Form.Label>
						<Input
							{...props}
							bind:value={$formData.name}
							placeholder={{ text: 'general', voice: 'voice-chat', dashboard: 'scoreboard' }[$formData.type]}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Dialog.Footer>
				<Button type="button" variant="outline" onclick={onClose}>Cancel</Button>
				<Form.Button>Create</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
