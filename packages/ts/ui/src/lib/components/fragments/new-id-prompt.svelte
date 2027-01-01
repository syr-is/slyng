<script lang="ts">
	import { onMount } from 'svelte';
	import { newIdOffered } from '@slyng/app-core/account-security';
	import NewIdDialog from './new-id-dialog.svelte';

	const { did }: { did: string } = $props();

	/** Settings has it as well, so someone who isn't ready is left alone for a while. */
	const PAUSE_MS = 7 * 24 * 60 * 60 * 1000;
	const key = $derived(`slyng:new-id-later:${did}`);
	let open = $state(false);

	onMount(async () => {
		if (Date.now() - Number(localStorage.getItem(key) ?? 0) < PAUSE_MS) return;
		open = await newIdOffered().catch(() => false);
	});

	function close(done: boolean) {
		if (!done) localStorage.setItem(key, String(Date.now()));
		open = false;
	}
</script>

{#if open}<NewIdDialog onClose={close} />{/if}
