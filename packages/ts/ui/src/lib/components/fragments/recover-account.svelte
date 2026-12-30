<script lang="ts">
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { SecondFactorCancelled } from '@slyng/app-core/second-factor';
	import { recoverAccount } from '@slyng/app-core/account-security';
	import { AccountRecoverFormSchema, type LocalAuthResponse } from '@slyng/types';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';

	const {
		onRecovered,
		onBack
	}: { onRecovered: (session: LocalAuthResponse) => Promise<void>; onBack: () => void } = $props();

	let problem = $state<string | null>(null);

	const form = superForm(defaults(zod4(AccountRecoverFormSchema)), {
		id: 'recover-account',
		SPA: true,
		validators: zod4Client(AccountRecoverFormSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			problem = null;
			try {
				const { username, recovery_code, new_password } = f.data;
				await onRecovered(await recoverAccount({ username, recovery_code, new_password }));
			} catch (err) {
				if (err instanceof SecondFactorCancelled) return;
				problem = err instanceof Error ? err.message : 'Something went wrong';
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<form method="POST" use:enhance class="flex flex-1 flex-col space-y-4">
	<p class="text-sm text-muted-foreground">
		Set a new password with the recovery code you saved. You'll be signed out everywhere else and
		get a new code.
	</p>
	{#if problem}
		<p
			role="alert"
			class="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive"
		>
			{problem}
		</p>
	{/if}
	<Form.Field {form} name="username">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>Username</Form.Label>
				<Input
					{...props}
					type="text"
					autocomplete="username"
					bind:value={$data.username}
					disabled={$submitting}
				/>
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>
	<Form.Field {form} name="recovery_code">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>Recovery code</Form.Label>
				<Input
					{...props}
					type="text"
					autocomplete="off"
					bind:value={$data.recovery_code}
					disabled={$submitting}
				/>
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>
	<Form.Field {form} name="new_password">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>New password</Form.Label>
				<Input
					{...props}
					type="password"
					autocomplete="new-password"
					bind:value={$data.new_password}
					disabled={$submitting}
				/>
			{/snippet}
		</Form.Control>
		<Form.Description>
			At least 8 characters with an uppercase letter, a lowercase letter and a number.
		</Form.Description>
		<Form.FieldErrors />
	</Form.Field>
	<Form.Field {form} name="confirm_password">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>Confirm new password</Form.Label>
				<Input
					{...props}
					type="password"
					autocomplete="new-password"
					bind:value={$data.confirm_password}
					disabled={$submitting}
				/>
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>
	<Form.Button class="mt-auto w-full" disabled={$submitting}>
		{$submitting ? 'Setting password…' : 'Set password and sign in'}
	</Form.Button>
	<button
		type="button"
		class="text-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
		onclick={onBack}
	>
		← Back to sign in
	</button>
</form>
