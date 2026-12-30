<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import * as Dialog from '@slyng/ui/dialog';
	import { toast } from 'svelte-sonner';

	const {
		title,
		text,
		action,
		run,
		onClose
	}: {
		title: string;
		text: string;
		/** What the button says. */
		action: string;
		run: () => Promise<unknown>;
		onClose: () => void;
	} = $props();
	let busy = $state(false);

	async function confirm() {
		busy = true;
		try {
			await run();
			onClose();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Something went wrong');
		}
		busy = false;
	}
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>{title}</Dialog.Title>
			<Dialog.Description>{text}</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="outline" onclick={onClose}>Cancel</Button>
			<Button variant="destructive" disabled={busy} onclick={confirm}>{action}</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
