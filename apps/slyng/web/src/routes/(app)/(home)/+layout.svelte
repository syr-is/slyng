<script lang="ts">
	// Home, Explore and the hashtags share the sidebar of /channels/@me.
	import Layout from '@slyng/ui/pages/dm-layout.svelte';
	let { children } = $props();
</script>

<Layout {children} />
