<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import { Button } from '@slyng/ui/button';
	import { ExternalLink, TriangleAlert } from '@lucide/svelte';
	import { getLeaving, stopLeaving } from '@slyng/app-core/stores/leaving.svelte';
	import { addTrustedDomain } from '@slyng/app-core/stores/trusted-domains.svelte';
	import { originHost } from '@slyng/app-core/utils/proxy';

	/** Asks before a link leads to another site. Mount it once. */

	const leaving = getLeaving();
	const host = $derived(originHost(leaving.href));
	let trustDomain = $state(false);

	$effect(() => {
		void leaving.href;
		trustDomain = false;
	});

	function proceed() {
		if (!leaving.href) return;
		if (trustDomain && host) addTrustedDomain(host);
		window.open(leaving.href, '_blank', 'noopener,noreferrer');
		stopLeaving();
	}
</script>

<!-- Only there while it asks, so that it comes after the dialog the link was in. -->
{#if leaving.href}
	<Dialog.Root open onOpenChange={(open) => !open && stopLeaving()}>
		<Dialog.Content class="sm:max-w-md">
			<Dialog.Header>
				<Dialog.Title class="flex items-center gap-2">
					<TriangleAlert class="h-5 w-5 text-amber-500" />
					Leaving slyng
				</Dialog.Title>
				<Dialog.Description>
					You're about to visit an external site. slyng can't vouch for what happens there.
				</Dialog.Description>
			</Dialog.Header>
			<div class="my-2 break-all rounded-md border border-border bg-muted/40 p-3 text-xs">
				<p class="font-mono text-foreground">{leaving.href}</p>
				<p class="mt-1 text-muted-foreground">Host: <span class="font-mono">{host}</span></p>
			</div>
			<label class="flex items-center gap-2 text-sm text-muted-foreground">
				<input type="checkbox" bind:checked={trustDomain} class="rounded border-border" />
				Always trust <span class="font-mono">{host}</span>
			</label>
			<Dialog.Footer class="gap-2 sm:gap-2">
				<Button variant="outline" onclick={stopLeaving}>Cancel</Button>
				<Button onclick={proceed}>
					<ExternalLink class="mr-1.5 h-4 w-4" />
					Continue
				</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
{/if}
