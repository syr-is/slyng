<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import SharedDashboards from './shared-dashboards.svelte';
</script>

<p class="mb-4 text-sm text-muted-foreground">
	Bots are accounts for programs you run. Make them and manage their tokens, commands and servers in
	the developer portal.
</p>
<Button href="/developers">Open the developer portal</Button>

<SharedDashboards />
