<script lang="ts">
	import { Star } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@slyng/ui/button';
	import { getRelations, setCloseFriend } from '@slyng/app-core/stores/relations.svelte';

	/** The star that puts a friend on your list of close friends. Nothing for anyone else. */
	const { did, name }: { did: string; name: string } = $props();

	const relations = getRelations();
	const close = $derived(relations.isCloseFriend(did));
	let busy = $state(false);

	async function toggle() {
		if (busy) return;
		busy = true;
		const next = !close;
		try {
			await setCloseFriend(did, next);
			toast.success(
				next
					? `${name} is a close friend now. They aren't told.`
					: `${name} isn't a close friend any more`
			);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Something went wrong');
		}
		busy = false;
	}
</script>

{#if relations.isFriend(did)}
	<Button
		variant="outline"
		size="sm"
		class="shrink-0 px-2"
		disabled={busy}
		onclick={toggle}
		aria-pressed={close}
		aria-label="Close friend"
		title={close ? 'Close friend. Press to remove' : 'Make a close friend'}
	>
		<Star class="h-4 w-4 {close ? 'fill-green-500 text-green-500' : ''}" />
	</Button>
{/if}
