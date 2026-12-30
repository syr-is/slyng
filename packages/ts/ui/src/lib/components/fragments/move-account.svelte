<script lang="ts">
	import { onDestroy } from 'svelte';
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import TransferProgress from '@slyng/ui/fragments/transfer-progress.svelte';
	import {
		moveUploaded,
		registerWithImport,
		startMove,
		uploadAccountFile,
		waitForMove
	} from '@slyng/app-core/upload/identity-migration';
	import {
		RegisterWithImportSchema,
		StartMoveSchema,
		type LocalAuthResponse,
		type StartMove,
		type Transfer
	} from '@slyng/types';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';

	const {
		inviteOnly,
		onMoved,
		onBack
	}: {
		inviteOnly: boolean;
		onMoved: (session: LocalAuthResponse) => Promise<void>;
		onBack: () => void;
	} = $props();

	let step = $state<'file' | 'checking' | 'account'>('file');
	let problem = $state<string | null>(null);
	let file = $state.raw<File | null>(null);
	let uploaded = $state<number | null>(null);
	let transfer = $state.raw<Transfer | null>(null);
	let work: AbortController | null = null;

	onDestroy(() => work?.abort());

	const fileForm = superForm(defaults(zod4(StartMoveSchema)), {
		id: 'move-file',
		SPA: true,
		resetForm: false,
		validators: zod4Client(StartMoveSchema),
		onUpdate: ({ form }) => {
			if (form.valid && file) void bring(file, form.data);
		}
	});
	const { form: fileData, enhance: fileEnhance } = fileForm;

	const accountForm = superForm(defaults(zod4(RegisterWithImportSchema)), {
		id: 'move-account',
		SPA: true,
		resetForm: false,
		validators: zod4Client(RegisterWithImportSchema),
		onUpdate: async ({ form }) => {
			if (!form.valid) return;
			problem = null;
			try {
				await onMoved(await registerWithImport(form.data));
			} catch (err) {
				problem = err instanceof Error ? err.message : 'Import failed';
			}
		}
	});
	const { form: accountData, enhance: accountEnhance, submitting } = accountForm;

	function pick(picked: File | undefined) {
		file = picked ?? null;
		$fileData.size = file?.size ?? 0;
	}

	async function bring(picked: File, input: StartMove) {
		const { signal } = (work = new AbortController());
		problem = null;
		transfer = null;
		uploaded = 0;
		step = 'checking';
		try {
			const invite_code = input.invite_code?.trim() || undefined;
			const move = await startMove({ size: input.size, invite_code });
			const ref = { id: move.transfer.id, token: move.token };
			await uploadAccountFile(move.upload_url, picked, signal, (percent) => (uploaded = percent));
			transfer = await moveUploaded(ref);
			uploaded = null;
			const checked = await waitForMove(ref, signal, (update) => (transfer = update));
			if (checked.status !== 'checked') {
				throw new Error(checked.error ?? "This file couldn't be imported.");
			}
			$accountData = { ...$accountData, ...ref, invite_code };
			step = 'account';
		} catch (err) {
			if (signal.aborted) return;
			startOver();
			problem = err instanceof Error ? err.message : 'Import failed';
		}
	}

	function startOver() {
		work?.abort();
		problem = null;
		pick(undefined);
		step = 'file';
	}
</script>

{#snippet link(label: string, onclick: () => void)}
	<button
		type="button"
		class="text-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
		{onclick}
	>
		{label}
	</button>
{/snippet}

<div class="flex flex-1 flex-col space-y-4">
	{#if problem}
		<p
			role="alert"
			class="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive"
		>
			{problem}
		</p>
	{/if}

	{#if step === 'file'}
		<form
			method="POST"
			enctype="multipart/form-data"
			use:fileEnhance
			class="flex flex-1 flex-col space-y-4"
		>
			<p class="text-sm text-muted-foreground">
				Move here with the file you exported on your old server, under Settings, Export and import.
				You keep your ID, profile, posts and files, and pick a username for this server.
			</p>
			<Form.Field form={fileForm} name="size">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Your export (.zip)</Form.Label>
						<input
							{...props}
							type="file"
							accept=".zip,application/zip"
							onchange={(e) => pick(e.currentTarget.files?.[0])}
							class="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-primary-foreground"
						/>
					{/snippet}
				</Form.Control>
			</Form.Field>
			{#if inviteOnly}
				<Form.Field form={fileForm} name="invite_code">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Invite code</Form.Label>
							<Input
								{...props}
								type="text"
								autocomplete="off"
								autocapitalize="off"
								bind:value={$fileData.invite_code}
							/>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			{/if}
			<Form.Button
				class="mt-auto w-full"
				disabled={!file || (inviteOnly && !$fileData.invite_code?.trim())}
			>
				Upload
			</Form.Button>
			{@render link('← Back to registration', onBack)}
		</form>
	{:else if step === 'checking'}
		<div class="flex flex-1 flex-col justify-center space-y-2">
			<h2 class="text-sm font-medium">
				{uploaded === null ? 'Checking your file' : 'Uploading your file'}
			</h2>
			<TransferProgress
				{transfer}
				{uploaded}
				note="Keep this page open. You'll pick a username next."
			/>
		</div>
		<Button type="button" variant="outline" class="w-full" onclick={startOver}>Cancel</Button>
	{:else}
		<form method="POST" use:accountEnhance class="flex flex-1 flex-col space-y-4">
			<p class="text-sm text-muted-foreground">
				Your file is fine. Your posts and files keep arriving after you're in, and Settings shows
				how far along they are.
			</p>
			<Form.Field form={accountForm} name="username">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>New username</Form.Label>
						<Input
							{...props}
							type="text"
							autocomplete="username"
							autocapitalize="off"
							placeholder="your_handle"
							bind:value={$accountData.username}
							disabled={$submitting}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field form={accountForm} name="password">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Password</Form.Label>
						<Input
							{...props}
							type="password"
							autocomplete="current-password"
							bind:value={$accountData.password}
							disabled={$submitting}
						/>
					{/snippet}
				</Form.Control>
				<Form.Description>The one you used on your old server.</Form.Description>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Button class="mt-auto w-full" disabled={$submitting}>
				{$submitting ? 'Signing in…' : 'Import & sign in'}
			</Form.Button>
			{@render link('Use a different file', startOver)}
		</form>
	{/if}
</div>
