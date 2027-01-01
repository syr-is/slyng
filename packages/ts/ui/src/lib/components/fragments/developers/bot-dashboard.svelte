<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { mayWith, updateBot } from '@slyng/app-core/stores/integrations.svelte';
	import { BotDashboardSchema, type BotView, type DashboardSurface } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import SwitchRow from './switch-row.svelte';

	const { bot }: { bot: BotView } = $props();
	let removing = $state(false);

	const places: { id: DashboardSurface; label: string; hint: string }[] = [
		{
			id: 'channel',
			label: 'Channels',
			hint: 'People who manage channels can add one that shows it.'
		},
		{ id: 'call', label: 'Calls', hint: 'Anyone in a call with the bot can open it.' },
		{ id: 'dm', label: 'Direct messages', hint: 'From a conversation with the bot.' }
	];

	// What someone is typing stays, whatever else changes about the bot.
	// svelte-ignore state_referenced_locally
	const start = bot.dashboard ?? { name: '', url: '', surfaces: ['channel' as const] };
	const form = superForm(defaults(start, zod4(BotDashboardSchema)), {
		SPA: true,
		dataType: 'json',
		resetForm: false,
		validators: zod4Client(BotDashboardSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				await updateBot(bot.did, { dashboard: f.data });
				toast.success('Saved');
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Couldn't save the dashboard");
			}
		}
	});
	const { form: data, enhance, submitting } = form;

	function toggle(place: DashboardSurface, on: boolean) {
		$data.surfaces = places
			.map((p) => p.id)
			.filter((id) => (id === place ? on : $data.surfaces.includes(id)));
	}
</script>

<h1 class="mb-1 text-xl font-semibold">Dashboard</h1>
<p class="mb-4 text-sm text-muted-foreground">
	A website of yours that people can open from the app. It runs in a locked frame, and only learns
	who someone is if they agree.
</p>
<form method="POST" use:enhance>
	<fieldset disabled={!mayWith(bot, 'write')} class="space-y-4">
		<Form.Field {form} name="name">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Name</Form.Label>
					<Input {...props} bind:value={$data.name} autocomplete="off" />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>
		<Form.Field {form} name="url">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Address</Form.Label>
					<Input
						{...props}
						bind:value={$data.url}
						inputmode="url"
						autocomplete="off"
						placeholder={bot.sandbox ? 'http://localhost:3000' : 'https://dash.example.com/slyng'}
					/>
				{/snippet}
			</Form.Control>
			<Form.Description>
				On a domain of its own. If you move it to another one, everyone is asked again before it
				opens.
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>
		<Form.Fieldset {form} name="surfaces">
			<Form.Legend>Where it opens</Form.Legend>
			<div class="rounded-lg border border-border bg-card px-3">
				{#each places as place (place.id)}
					<SwitchRow
						label={place.label}
						hint={place.hint}
						checked={$data.surfaces.includes(place.id)}
						onChange={(on) => toggle(place.id, on)}
					/>
				{/each}
			</div>
			<Form.FieldErrors />
		</Form.Fieldset>
		<div class="flex flex-wrap gap-2">
			<Form.Button disabled={$submitting}>Save</Form.Button>
			{#if bot.dashboard}
				<Button type="button" variant="outline" onclick={() => (removing = true)}>
					Remove dashboard
				</Button>
			{/if}
		</div>
	</fieldset>
</form>

{#if removing}
	<ConfirmDialog
		title="Remove the dashboard?"
		text="Nobody can open it anymore. Channels that show it stay, but are empty until you add one again."
		action="Remove"
		run={() => updateBot(bot.did, { dashboard: null })}
		onClose={() => (removing = false)}
	/>
{/if}
