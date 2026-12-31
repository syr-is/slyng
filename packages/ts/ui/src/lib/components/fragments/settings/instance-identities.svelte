<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import { adminIdentities, adminSetIdentityMoves } from '@slyng/app-core/stores/instance.svelte';
	import {
		IdentityMovePatchSchema,
		type IdentityMoveMode,
		type IdentityMoveOverview
	} from '@slyng/types';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';

	const MODES: { value: IdentityMoveMode; label: string; hint: string }[] = [
		{ value: 'off', label: 'Off', hint: 'Accounts that have moved stay moved.' },
		{ value: 'admins', label: 'Admins only', hint: 'Try it with your own account first.' },
		{
			value: 'everyone',
			label: 'Everyone',
			hint: 'People move when they sign in, or when they confirm it in the app. Bots move by themselves.'
		}
	];

	let overview = $state<IdentityMoveOverview | null>(null);
	let problem = $state(false);

	const form = superForm(defaults(zod4(IdentityMovePatchSchema)), {
		id: 'identity-moves',
		SPA: true,
		resetForm: false,
		validators: zod4Client(IdentityMovePatchSchema),
		onUpdate: async ({ form: f, cancel }) => {
			if (!f.valid) return;
			try {
				show(await adminSetIdentityMoves(f.data));
				toast.success('Saved');
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Couldn't save that");
			}
			// Keeps what `show` filled in.
			cancel();
		}
	});
	const { form: data, enhance, submitting } = form;

	function show(now: IdentityMoveOverview) {
		overview = now;
		$data = { mode: now.mode, backup_confirmed: false };
	}

	async function load() {
		problem = false;
		try {
			show(await adminIdentities());
		} catch {
			problem = true;
		}
	}
	onMount(load);

	const counts = $derived(
		overview && [
			{ label: 'Have a new ID', count: overview.moved },
			{ label: 'Can get one', count: overview.can_move },
			{ label: "Can't yet", count: overview.cannot_move }
		]
	);
</script>

<section class="space-y-4" aria-labelledby="identities">
	<div>
		<h2 id="identities" class="text-sm font-medium">Identities</h2>
		<p class="text-xs text-muted-foreground">
			Older accounts can move to a new ID with post-quantum keys. New accounts have one from the
			start.
		</p>
	</div>

	{#if problem}
		<div class="flex items-center justify-between gap-3 rounded-md border border-border p-3">
			<p role="alert" class="text-sm text-destructive">Couldn't load this.</p>
			<Button size="sm" variant="outline" onclick={load}>Try again</Button>
		</div>
	{:else if counts}
		<dl class="grid grid-cols-3 gap-2 rounded-md border border-border bg-muted/30 p-3">
			{#each counts as { label, count } (label)}
				<div>
					<dt class="text-xs text-muted-foreground">{label}</dt>
					<dd class="text-lg font-semibold tabular-nums">{count}</dd>
				</div>
			{/each}
		</dl>
		<p class="text-xs text-muted-foreground">
			Accounts whose key is on their own device can't move yet. They go on working as they are.
		</p>

		<form method="POST" use:enhance class="space-y-4">
			<Form.Fieldset {form} name="mode" class="space-y-2">
				<Form.Legend class="text-sm font-medium">Who may move</Form.Legend>
				{#each MODES as { value, label, hint } (value)}
					<label class="flex items-start gap-2 text-sm">
						<input
							type="radio"
							name="mode"
							{value}
							bind:group={$data.mode}
							class="mt-1 accent-primary"
						/>
						<span>
							{label}
							<span class="block text-xs text-muted-foreground">{hint}</span>
						</span>
					</label>
				{/each}
			</Form.Fieldset>
			{#if $data.mode !== 'off' && $data.mode !== overview?.mode}
				<Form.Field {form} name="backup_confirmed">
					<Form.Control>
						{#snippet children({ props })}
							<label class="flex items-start gap-2 text-sm">
								<input
									{...props}
									type="checkbox"
									bind:checked={$data.backup_confirmed}
									class="mt-1 accent-primary"
								/>
								<span>
									I made a backup today, and restored it once to check it
									<span class="block text-xs text-muted-foreground">
										Nothing else can undo a move, or bring this server back to 1.3.
									</span>
								</span>
							</label>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			{/if}
			<Form.Button size="sm" disabled={$submitting || $data.mode === overview?.mode}>
				{$submitting ? 'Saving…' : 'Save'}
			</Form.Button>
		</form>
	{/if}
</section>
