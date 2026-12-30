<script lang="ts">
	import { onMount } from 'svelte';
	import DeleteAccountPanel from './delete-account-panel.svelte';
	import TwoFactorPanel from './two-factor-panel.svelte';
	import { SecondFactorCancelled } from '@slyng/app-core/second-factor';
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import RecoveryCode from '@slyng/ui/fragments/recovery-code.svelte';
	import {
		changePassword,
		createRecoveryCode,
		getSecurity
	} from '@slyng/app-core/account-security';
	import {
		PasswordChangeFormSchema,
		PasswordConfirmSchema,
		type AccountSecurity
	} from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';

	let security = $state<AccountSecurity | null>(null);
	let asking = $state(false);
	let newCode = $state<string | null>(null);

	async function load() {
		try {
			security = await getSecurity();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Failed to load security settings');
		}
	}
	onMount(load);

	const form = superForm(defaults(zod4(PasswordChangeFormSchema)), {
		id: 'change-password',
		SPA: true,
		resetForm: true,
		validators: zod4Client(PasswordChangeFormSchema),
		onUpdate: async ({ form: f, cancel }) => {
			if (!f.valid) return;
			try {
				const { current_password, new_password } = f.data;
				await changePassword({ current_password, new_password });
				toast.success('Password changed. Your other devices were signed out.');
			} catch (err) {
				// Cancel, so what they typed isn't cleared.
				cancel();
				if (err instanceof SecondFactorCancelled) return;
				toast.error(err instanceof Error ? err.message : 'Failed to change your password');
			}
		}
	});
	const { form: data, enhance, submitting } = form;

	const codeForm = superForm(defaults(zod4(PasswordConfirmSchema)), {
		id: 'recovery-code',
		SPA: true,
		resetForm: true,
		validators: zod4Client(PasswordConfirmSchema),
		onUpdate: async ({ form: f, cancel }) => {
			if (!f.valid) return;
			try {
				newCode = (await createRecoveryCode(f.data.password)).recovery_code;
				await load();
			} catch (err) {
				cancel();
				if (err instanceof SecondFactorCancelled) return;
				toast.error(err instanceof Error ? err.message : 'Failed to make a recovery code');
			}
		}
	});
	const { form: codeData, enhance: codeEnhance, submitting: codeSubmitting } = codeForm;

	function closeDialog() {
		asking = false;
		newCode = null;
	}
</script>

<h1 class="mb-4 text-xl font-semibold">Security</h1>

{#if security && !security.has_password}
	<p class="text-sm text-muted-foreground">
		You sign in with a key kept on your own device, so there is no password here to change or
		recover.
	</p>
{:else if security}
	<section class="space-y-3 rounded-md border border-border p-4">
		<h2 class="text-sm font-medium">Recovery code</h2>
		<p class="text-sm text-muted-foreground">
			{#if security.recovery_code_created_at}
				You have a code, made on {new Date(security.recovery_code_created_at).toLocaleDateString()}.
				Lost it? Make a new one and the old one stops working.
			{:else}
				You don't have one. If you forget your password, nobody can get your account back for you.
			{/if}
		</p>
		<Button
			size="sm"
			variant={security.recovery_code_created_at ? 'outline' : 'default'}
			onclick={() => (asking = true)}
		>
			{security.recovery_code_created_at ? 'Make a new code' : 'Make a recovery code'}
		</Button>
	</section>

	<TwoFactorPanel status={security} onChange={load} />

	<form method="POST" use:enhance class="mt-6 space-y-4 rounded-md border border-border p-4">
		<h2 class="text-sm font-medium">Change password</h2>
		<Form.Field {form} name="current_password">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Current password</Form.Label>
					<Input
						{...props}
						type="password"
						autocomplete="current-password"
						bind:value={$data.current_password}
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
		<p class="text-xs text-muted-foreground">
			This signs you out everywhere else. Identity files you exported earlier still open with your
			old password.
		</p>
		<Form.Button disabled={$submitting}>Change password</Form.Button>
	</form>

	<DeleteAccountPanel />
{/if}

<Dialog.Root open={asking} onOpenChange={(open) => !open && closeDialog()}>
	<Dialog.Content class="sm:max-w-md">
		{#if newCode}
			<Dialog.Title class="sr-only">Your new recovery code</Dialog.Title>
			<RecoveryCode code={newCode} onDone={closeDialog} />
		{:else}
			<Dialog.Header>
				<Dialog.Title>Make a recovery code</Dialog.Title>
				<Dialog.Description
					>Your password unlocks your key so the code can open it too.</Dialog.Description
				>
			</Dialog.Header>
			<form method="POST" use:codeEnhance class="space-y-4">
				<Form.Field form={codeForm} name="password">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Password</Form.Label>
							<Input
								{...props}
								type="password"
								autocomplete="current-password"
								bind:value={$codeData.password}
							/>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
				<Dialog.Footer>
					<Button type="button" variant="outline" onclick={closeDialog}>Cancel</Button>
					<Form.Button disabled={$codeSubmitting}>Make code</Form.Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
