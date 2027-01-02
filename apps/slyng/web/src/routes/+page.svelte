<script lang="ts">
	import { goto } from '$app/navigation';
	import { checkAuth } from '@slyng/app-core/stores/auth.svelte';

	const redirect = checkAuth().then((user) => {
		goto(user ? '/home' : '/login', { replaceState: true });
	});
</script>

{#await redirect}
	<div class="flex min-h-screen items-center justify-center bg-background">
		<p class="text-sm text-muted-foreground">Loading...</p>
	</div>
{/await}
