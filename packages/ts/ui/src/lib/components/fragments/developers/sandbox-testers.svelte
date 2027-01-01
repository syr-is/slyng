<script lang="ts">
	// People who may use the sandbox, without seeing these pages.
	import { Button } from '@slyng/ui/button';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { onIntegrationsChange } from '@slyng/app-core/stores/integrations.svelte';
	import { inviteTester, listTesters, removeTester } from '@slyng/app-core/stores/sandboxes';
	import { AddTesterSchema, type BotView, type SandboxTester } from '@slyng/types';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import PersonRow from './person-row.svelte';
	import { tellProblem } from './problem';

	const { bot, mayChange }: { bot: BotView; mayChange: boolean } = $props();
	let testers = $state<SandboxTester[] | null>(null);
	let removing = $state<SandboxTester | null>(null);

	async function load() {
		try {
			testers = await listTesters(bot.did);
		} catch (err) {
			tellProblem(err, "Couldn't load the testers");
		}
	}
	onMount(() => {
		void load();
		return onIntegrationsChange(load);
	});

	const form = superForm(defaults(zod4(AddTesterSchema)), {
		id: 'new-tester',
		SPA: true,
		validators: zod4Client(AddTesterSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				await inviteTester(bot.did, f.data.username);
				toast.success('Asked');
				await load();
			} catch (err) {
				tellProblem(err, "Couldn't ask them");
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<section class="mt-8 space-y-3" aria-label="Testers">
	<h2 class="text-sm font-medium">Testers</h2>
	<p class="text-sm text-muted-foreground">
		They can use the bot once they accept, but don't see these pages.
		{#if bot.team}People in the team who work on it don't need to be added.{/if}
	</p>
	{#if testers?.length}
		<ul class="divide-y divide-border rounded-lg border border-border bg-card">
			{#each testers as tester (tester.did)}
				<PersonRow
					name={tester.name}
					picture={tester.avatar_url}
					hint={tester.accepted ? 'Tester' : 'Asked, no answer yet'}
				>
					{#if mayChange}
						<Button
							variant="destructive"
							class="h-9"
							aria-label="Remove {tester.name}"
							onclick={() => (removing = tester)}
						>
							Remove
						</Button>
					{/if}
				</PersonRow>
			{/each}
		</ul>
	{/if}
	{#if mayChange}
		<form method="POST" use:enhance>
			<Form.Field {form} name="username">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Username</Form.Label>
						<div class="flex gap-2">
							<Input
								{...props}
								bind:value={$data.username}
								autocomplete="off"
								autocapitalize="off"
								placeholder="Somebody on this site"
							/>
							<Form.Button variant="outline" disabled={$submitting}>Ask to test</Form.Button>
						</div>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		</form>
	{/if}
</section>

{#if removing}
	{@const { did, name } = removing}
	<ConfirmDialog
		title="Remove {name}?"
		text="They can't use the bot anymore, leave its test servers, and what they allowed it ends."
		action="Remove"
		run={async () => {
			await removeTester(bot.did, did);
			await load();
		}}
		onClose={() => (removing = null)}
	/>
{/if}
