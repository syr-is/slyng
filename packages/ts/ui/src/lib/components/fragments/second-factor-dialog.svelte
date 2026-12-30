<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import { Label } from '@slyng/ui/label';
	import {
		answerWithPasskey,
		getSecondFactorQuestion,
		passkeysWork
	} from '@slyng/app-core/second-factor';
	import type { SecondFactorMethod } from '@slyng/types';
	import { KeyRound } from '@lucide/svelte';

	/** Asks for the second factor whenever a request needs one. Mount it once. */

	const question = $derived(getSecondFactorQuestion());
	const methods = $derived(
		(question?.methods ?? []).filter((m) => m !== 'passkey' || passkeysWork())
	);
	const ORDER: SecondFactorMethod[] = ['totp', 'passkey', 'backup'];
	let picked = $state<SecondFactorMethod | null>(null);
	const method = $derived(
		picked && methods.includes(picked) ? picked : ORDER.find((m) => methods.includes(m))
	);

	let code = $state('');
	let sent = $state(false);
	let problem = $state<string | null>(null);

	$effect(() => {
		// A new question, or the same one again after a wrong answer.
		if (question) {
			code = '';
			sent = false;
			problem = null;
		} else {
			picked = null;
		}
	});

	const SWITCH = {
		totp: 'Use your authenticator app',
		passkey: 'Use a passkey',
		backup: 'Use a backup code'
	} as const;

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!question || !code.trim() || sent || !method || method === 'passkey') return;
		sent = true;
		question.answer({ method, code: code.trim() });
	}

	async function usePasskey() {
		if (!question?.passkey || sent) return;
		sent = true;
		problem = null;
		const asked = question;
		try {
			asked.answer(await answerWithPasskey(question.passkey));
		} catch {
			sent = false;
			problem = 'Your browser stopped the passkey. Try again.';
		}
	}
</script>

<Dialog.Root open={!!question} onOpenChange={(open) => !open && question?.answer(null)}>
	<!-- Mounted before the dialogs that lead to it, so it has to be lifted over them. -->
	<Dialog.Content class="z-[60] sm:max-w-sm">
		<Dialog.Header>
			<Dialog.Title>Two-factor check</Dialog.Title>
			<Dialog.Description>{question?.message}</Dialog.Description>
		</Dialog.Header>
		{#if problem}<p role="alert" class="text-sm text-destructive">{problem}</p>{/if}

		{#if method === 'passkey'}
			<Button onclick={usePasskey} disabled={sent}>
				<KeyRound class="mr-1.5 h-4 w-4" /> Continue with your passkey
			</Button>
		{:else if method}
			<form onsubmit={submit} class="space-y-4">
				<div class="space-y-2">
					<Label for="second-factor-code">
						{method === 'totp' ? '6-digit code from your app' : 'Backup code'}
					</Label>
					{#key method}
						<Input
							id="second-factor-code"
							bind:value={code}
							autofocus
							autocomplete="one-time-code"
							inputmode={method === 'totp' ? 'numeric' : 'text'}
							maxlength={method === 'totp' ? 7 : 40}
						/>
					{/key}
				</div>
				<Button type="submit" class="w-full" disabled={sent || !code.trim()}>Confirm</Button>
			</form>
		{/if}

		<div class="flex flex-col items-center gap-2">
			{#each ORDER.filter((m) => m !== method && methods.includes(m)) as other (other)}
				<button
					type="button"
					class="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
					onclick={() => {
						picked = other;
						code = '';
					}}
				>
					{SWITCH[other]}
				</button>
			{/each}
		</div>
	</Dialog.Content>
</Dialog.Root>
