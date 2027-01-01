<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import { Label } from '@slyng/ui/label';
	import { getPasswordQuestion } from '@slyng/app-core/confirm';

	/** Asks for the password before something that matters. Mount it once. */

	const question = $derived(getPasswordQuestion());
	let password = $state('');

	$effect(() => {
		// A new question, or the same one again after a wrong answer.
		void question;
		password = '';
	});

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (password) question?.answer(password);
	}
</script>

<!-- Only there while it asks, so that it comes after the dialog that led to it and dims it. -->
{#if question}
	<Dialog.Root open onOpenChange={(open) => !open && question.answer(null)}>
		<Dialog.Content class="sm:max-w-sm">
			<Dialog.Header>
				<Dialog.Title>Is it you?</Dialog.Title>
				<Dialog.Description>{question.message}</Dialog.Description>
			</Dialog.Header>
			<form onsubmit={submit} class="space-y-4">
				<div class="space-y-2">
					<Label for="confirm-password">Your password</Label>
					<Input
						id="confirm-password"
						type="password"
						bind:value={password}
						autofocus
						autocomplete="current-password"
					/>
				</div>
				<Button type="submit" class="w-full" disabled={!password}>Confirm</Button>
			</form>
		</Dialog.Content>
	</Dialog.Root>
{/if}
