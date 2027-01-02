<script lang="ts">
	// Where your application to a server stands: waiting, or when you can try again.
	import { Button } from '@slyng/ui/button';
	import { applyAgainAt, withdrawApplication } from '@slyng/app-core/stores/applications.svelte';
	import type { ServerApplication } from '@slyng/types';
	import { Clock } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';

	const { application, serverName }: { application: ServerApplication; serverName: string } =
		$props();
	const again = $derived(applyAgainAt(application));
	let busy = $state(false);

	async function withdraw() {
		busy = true;
		try {
			await withdrawApplication(application.server_id);
			toast.success('You took your application back');
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't take it back");
		}
		busy = false;
	}
</script>

{#if application.status === 'open'}
	<div class="flex flex-wrap items-center gap-2">
		<span class="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
			<Clock class="h-4 w-4 shrink-0" /> Waiting for approval
		</span>
		<Button
			variant="ghost"
			class="h-9 tap:h-11"
			disabled={busy}
			aria-label="Withdraw your application to {serverName}"
			onclick={withdraw}>Withdraw</Button
		>
	</div>
{:else if again}
	<div class="text-sm text-muted-foreground">
		<p>
			Your application was declined. You can apply again on {again.toLocaleDateString([], {
				dateStyle: 'long'
			})}.
		</p>
		{#if application.reason}
			<p class="mt-1 [overflow-wrap:anywhere]">They wrote: {application.reason}</p>
		{/if}
	</div>
{/if}
