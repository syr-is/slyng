<script lang="ts">
	import QRCode from 'qrcode';
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import SaveCodes from '@slyng/ui/fragments/save-codes.svelte';
	import {
		addPasskey,
		confirmTotp,
		newBackupCodes,
		passkeysWork,
		removeSecondFactor,
		SecondFactorCancelled,
		startTotp
	} from '@slyng/app-core/second-factor';
	import {
		PasswordConfirmSchema,
		TotpConfirmSchema,
		type SecondFactor,
		type SecondFactorStatus,
		type TotpSetup
	} from '@slyng/types';
	import { KeyRound, Smartphone } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';

	const { status, onChange }: { status: SecondFactorStatus; onChange: () => Promise<void> } =
		$props();

	type Task = { kind: 'totp' | 'passkey' | 'codes' } | { kind: 'remove'; factor: SecondFactor };

	let task = $state<Task | null>(null);
	let setup = $state<(TotpSetup & { qr: string }) | null>(null);
	let codes = $state<string[]>([]);

	const hasTotp = $derived(status.factors.some((f) => f.method === 'totp'));
	const title = $derived(
		task?.kind === 'totp'
			? 'Add an authenticator app'
			: task?.kind === 'passkey'
				? 'Add a passkey'
				: task?.kind === 'codes'
					? 'Make new backup codes'
					: `Remove ${task?.kind === 'remove' ? task.factor.name : ''}`
	);

	function start(next: Task) {
		setup = null;
		codes = [];
		task = next;
	}

	/** Show the codes if there are any, or finish. */
	async function finish(backup: string[], message: string) {
		toast.success(message);
		codes = backup;
		if (!backup.length) task = null;
		await onChange();
	}

	const passwordForm = superForm(defaults(zod4(PasswordConfirmSchema)), {
		id: 'two-factor-password',
		SPA: true,
		resetForm: true,
		validators: zod4Client(PasswordConfirmSchema),
		onUpdate: async ({ form, cancel }) => {
			if (!form.valid || !task) return;
			const { password } = form.data;
			try {
				if (task.kind === 'totp') {
					const made = await startTotp(password);
					setup = { ...made, qr: await QRCode.toDataURL(made.url, { width: 200, margin: 1 }) };
				} else if (task.kind === 'passkey') {
					const name = `Passkey added ${new Date().toLocaleDateString()}`;
					await finish((await addPasskey(password, name)).backup_codes, 'Passkey added');
				} else if (task.kind === 'codes') {
					await finish((await newBackupCodes(password)).backup_codes, 'New backup codes made');
				} else if (task.kind === 'remove') {
					const { factor } = task;
					await removeSecondFactor(factor.id, password);
					await finish([], `${factor.name} removed`);
				}
			} catch (err) {
				cancel();
				if (err instanceof SecondFactorCancelled) return;
				toast.error(err instanceof Error ? err.message : 'Something went wrong');
			}
		}
	});
	const {
		form: passwordData,
		enhance: passwordEnhance,
		submitting: passwordSubmitting
	} = passwordForm;

	const codeForm = superForm(defaults(zod4(TotpConfirmSchema)), {
		id: 'two-factor-code',
		SPA: true,
		resetForm: true,
		validators: zod4Client(TotpConfirmSchema),
		onUpdate: async ({ form, cancel }) => {
			if (!form.valid) return;
			try {
				await finish((await confirmTotp(form.data.code)).backup_codes, 'Authenticator app added');
			} catch (err) {
				cancel();
				toast.error(err instanceof Error ? err.message : 'Something went wrong');
			}
		}
	});
	const { form: codeData, enhance: codeEnhance, submitting: codeSubmitting } = codeForm;
</script>

<section class="mt-6 space-y-3 rounded-md border border-border p-4">
	<h2 class="text-sm font-medium">Two-factor sign-in</h2>
	<p class="text-sm text-muted-foreground">
		Asks for a second proof when you sign in, export your identity, or change anything on this page.
		Your password is still needed: it's what unlocks your identity key.
	</p>

	{#if status.factors.length}
		<ul class="divide-y divide-border rounded-md border border-border">
			{#each status.factors as factor (factor.id)}
				<li class="flex items-center gap-3 px-3 py-2">
					{#if factor.method === 'totp'}
						<Smartphone class="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
					{:else}
						<KeyRound class="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
					{/if}
					<div class="min-w-0 flex-1">
						<p class="truncate text-sm">{factor.name}</p>
						<p class="truncate text-xs text-muted-foreground">
							{factor.last_used_at
								? `Last used ${new Date(factor.last_used_at).toLocaleDateString()}`
								: 'Not used yet'}
						</p>
					</div>
					<Button
						size="sm"
						variant="ghost"
						aria-label="Remove {factor.name}"
						onclick={() => start({ kind: 'remove', factor })}
					>
						Remove
					</Button>
				</li>
			{/each}
		</ul>
	{/if}

	<div class="flex flex-wrap gap-2">
		{#if !hasTotp}
			<Button size="sm" variant="outline" onclick={() => start({ kind: 'totp' })}>
				Add authenticator app
			</Button>
		{/if}
		{#if passkeysWork()}
			<Button size="sm" variant="outline" onclick={() => start({ kind: 'passkey' })}>
				Add passkey
			</Button>
		{/if}
	</div>

	{#if status.factors.length}
		<div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
			<p class="text-sm text-muted-foreground">
				{status.backup_codes_left} backup {status.backup_codes_left === 1 ? 'code' : 'codes'} left
			</p>
			<Button size="sm" variant="ghost" onclick={() => start({ kind: 'codes' })}>
				Make new backup codes
			</Button>
		</div>
		{#if !hasTotp}
			<p class="text-xs text-muted-foreground">
				Passkeys only work on this website. In the desktop and phone apps you'd need a backup code,
				so consider adding an authenticator app too.
			</p>
		{/if}
	{/if}
</section>

<Dialog.Root open={!!task} onOpenChange={(open) => !open && (task = null)}>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-md">
		{#if codes.length}
			<Dialog.Title class="sr-only">Backup codes</Dialog.Title>
			<SaveCodes
				title="Save your backup codes"
				{codes}
				filename="slyng-backup-codes.txt"
				onDone={() => (task = null)}
			>
				Each code works once, in place of your app or passkey. If you lose your phone and these
				codes, you can't get in. They won't be shown again.
			</SaveCodes>
		{:else if setup}
			<Dialog.Header>
				<Dialog.Title>{title}</Dialog.Title>
				<Dialog.Description>
					Scan this with your authenticator app, then type the code it shows.
				</Dialog.Description>
			</Dialog.Header>
			<div class="flex flex-col items-center gap-3">
				<img
					src={setup.qr}
					alt="QR code for your authenticator app"
					width="200"
					height="200"
					class="rounded-md border border-border"
				/>
				<p class="text-center text-xs text-muted-foreground">
					Can't scan it? Type this in:
					<code data-testid="totp-secret" class="mt-1 block break-all text-foreground select-all"
						>{setup.secret}</code
					>
				</p>
			</div>
			<form method="POST" use:codeEnhance class="space-y-4">
				<Form.Field form={codeForm} name="code">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>6-digit code</Form.Label>
							<Input
								{...props}
								bind:value={$codeData.code}
								inputmode="numeric"
								autocomplete="one-time-code"
								maxlength={7}
							/>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
				<Form.Button class="w-full" disabled={$codeSubmitting}>Turn on</Form.Button>
			</form>
		{:else}
			<Dialog.Header>
				<Dialog.Title>{title}</Dialog.Title>
				<Dialog.Description>Enter your password to continue.</Dialog.Description>
			</Dialog.Header>
			<form method="POST" use:passwordEnhance class="space-y-4">
				<Form.Field form={passwordForm} name="password">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Password</Form.Label>
							<Input
								{...props}
								type="password"
								autocomplete="current-password"
								bind:value={$passwordData.password}
							/>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
				<Dialog.Footer>
					<Button type="button" variant="outline" onclick={() => (task = null)}>Cancel</Button>
					<Form.Button
						disabled={$passwordSubmitting}
						variant={task?.kind === 'remove' ? 'destructive' : 'default'}
					>
						{task?.kind === 'remove' ? 'Remove' : 'Continue'}
					</Form.Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
