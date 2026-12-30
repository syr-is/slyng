<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import SaveCodes from './save-codes.svelte';

	/** The one time a token or webhook address is shown. */
	const {
		title,
		secret,
		filename,
		hint,
		onClose
	}: { title: string; secret: string; filename: string; hint: string; onClose: () => void } =
		$props();
</script>

<Dialog.Root open>
	<Dialog.Content
		class="sm:max-w-md"
		showCloseButton={false}
		interactOutsideBehavior="ignore"
		escapeKeydownBehavior="ignore"
	>
		<Dialog.Title class="sr-only">{title}</Dialog.Title>
		<div class="min-w-0 [&_li]:break-all">
			<SaveCodes {title} codes={[secret]} {filename} onDone={onClose}>
				{hint} It won't be shown again, but you can replace it with a new one.
			</SaveCodes>
		</div>
	</Dialog.Content>
</Dialog.Root>
