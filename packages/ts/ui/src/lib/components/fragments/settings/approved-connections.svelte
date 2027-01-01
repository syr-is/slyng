<script lang="ts">
	import {
		endGrant,
		removeConnection,
		watchConnections
	} from '@slyng/app-core/stores/connections.svelte';
	import type { ConnectionGrant } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import ConnectionsList from './connections-list.svelte';

	const connections = watchConnections();

	async function end(grant: ConnectionGrant) {
		try {
			await endGrant(grant.id);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't end that");
		}
	}
</script>

<section>
	<h2 class="mb-1 text-sm font-medium">Bots and websites you approved</h2>
	<p class="mb-3 text-sm text-muted-foreground">
		What they may do for you and what they know about you. What you remove stops right away.
	</p>
	<ConnectionsList
		connections={connections.list}
		failed={connections.failed}
		onRemove={(one) => removeConnection(one.id)}
		onEndGrant={end}
	/>
</section>
