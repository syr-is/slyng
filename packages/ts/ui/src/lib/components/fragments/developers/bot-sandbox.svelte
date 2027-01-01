<script lang="ts">
	// What only a sandbox has: a name, an end, servers to try it in, and testers.
	import { goto } from '$app/navigation';
	import { Button } from '@slyng/ui/button';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { deleteBot, mayWith } from '@slyng/app-core/stores/integrations.svelte';
	import { resetSandbox, updateSandbox } from '@slyng/app-core/stores/sandboxes';
	import { UpdateSandboxSchema, type BotView, type SandboxView } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { z } from 'zod';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import { tellProblem } from './problem';
	import SandboxTesters from './sandbox-testers.svelte';
	import TestServers from './test-servers.svelte';

	const { bot, sandbox }: { bot: BotView; sandbox: SandboxView } = $props();
	const mayChange = $derived(mayWith(bot, 'write'));
	let asking = $state<'reset' | 'delete' | null>(null);

	/** The last day it is on, where they are. */
	const dayOf = (ends: string | null) => {
		if (!ends) return '';
		const at = new Date(new Date(ends).getTime() - 1);
		const two = (n: number) => String(n).padStart(2, '0');
		return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
	};
	const endOf = (day: string) => {
		const [year, month, date] = day.split('-').map(Number);
		return new Date(year, month - 1, date + 1).toISOString();
	};

	const schema = z.object({
		name: UpdateSandboxSchema.shape.name.unwrap(),
		last_day: z.union([z.literal(''), z.iso.date()])
	});
	// What someone is typing stays, whatever else changes about it.
	// svelte-ignore state_referenced_locally
	const start = { name: sandbox.name, last_day: dayOf(sandbox.ends_at) };
	const form = superForm(defaults(start, zod4(schema)), {
		id: 'sandbox',
		SPA: true,
		resetForm: false,
		validators: zod4Client(schema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			const { name, last_day } = f.data;
			try {
				await updateSandbox(bot.did, { name, ends_at: last_day ? endOf(last_day) : null });
				toast.success('Saved');
			} catch (err) {
				tellProblem(err, "Couldn't save that");
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<h1 class="mb-4 text-xl font-semibold">Sandbox</h1>
<form method="POST" use:enhance>
	<fieldset disabled={!mayChange} class="space-y-4">
		<Form.Field {form} name="name">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Name</Form.Label>
					<Input {...props} bind:value={$data.name} autocomplete="off" />
				{/snippet}
			</Form.Control>
			<Form.Description>Shown next to the bot wherever it writes.</Form.Description>
			<Form.FieldErrors />
		</Form.Field>
		<Form.Field {form} name="last_day">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>
						Last day <span class="font-normal text-muted-foreground">(optional)</span>
					</Form.Label>
					<Input {...props} type="date" bind:value={$data.last_day} />
				{/snippet}
			</Form.Control>
			<Form.Description>
				After it the sandbox is switched off. Nothing is deleted, and a later day turns it on again.
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>
		<Form.Button disabled={$submitting}>Save</Form.Button>
	</fieldset>
</form>

<TestServers {bot} {mayChange} />
<SandboxTesters {bot} {mayChange} />

{#if mayChange}
	<div class="mt-8 flex flex-wrap gap-2">
		<Button variant="outline" onclick={() => (asking = 'reset')}>Reset</Button>
		{#if mayWith(bot, 'delete')}
			<Button variant="destructive" onclick={() => (asking = 'delete')}>Delete sandbox</Button>
		{/if}
	</div>
{/if}

{#if asking === 'reset'}
	<ConfirmDialog
		title="Reset {sandbox.name}?"
		text="Messages in its test servers are cleared, and what people allowed it and its counts are removed. Its settings, tokens, key and testers stay."
		action="Reset"
		run={async () => {
			await resetSandbox(bot.did);
			toast.success('Reset');
		}}
		onClose={() => (asking = null)}
	/>
{:else if asking === 'delete'}
	<ConfirmDialog
		title="Delete {sandbox.name}?"
		text="Its tokens stop working and its test servers are deleted. The live bot isn't touched."
		action="Delete"
		run={async () => {
			const to = bot.production?.did;
			await deleteBot(bot.did);
			await goto(to ? `/developers/${encodeURIComponent(to)}` : '/developers');
		}}
		onClose={() => (asking = null)}
	/>
{/if}
