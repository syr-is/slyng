<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Button } from '@slyng/ui/button';
	import { Check, Copy, Download } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';

	const {
		title,
		codes,
		filename,
		children,
		onDone
	}: {
		title: string;
		codes: string[];
		filename: string;
		/** Why they matter. */
		children: Snippet;
		onDone: () => void;
	} = $props();

	let saved = $state(false);
	let copied = $state(false);

	async function copy() {
		try {
			await navigator.clipboard.writeText(codes.join('\n'));
			copied = true;
		} catch {
			toast.error("Couldn't copy. Select the text and copy it yourself.");
		}
	}

	function download() {
		const text = `${title} (${window.location.host})\n\n${codes.join('\n')}\n`;
		const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = filename;
		link.click();
		URL.revokeObjectURL(url);
	}
</script>

<div class="space-y-4">
	<div class="space-y-1">
		<h2 class="text-lg font-semibold">{title}</h2>
		<p class="text-sm text-muted-foreground">{@render children()}</p>
	</div>
	<ul
		data-testid="codes"
		class="grid gap-x-6 gap-y-1 rounded-md border border-border bg-muted px-3 py-4 text-center font-mono text-sm select-all {codes.length >
		1
			? 'grid-cols-2'
			: ''}"
	>
		{#each codes as code (code)}<li>{code}</li>{/each}
	</ul>
	<div class="flex gap-2">
		<Button type="button" variant="outline" class="flex-1" onclick={copy}>
			{#if copied}<Check class="mr-1.5 h-4 w-4" /> Copied{:else}<Copy class="mr-1.5 h-4 w-4" /> Copy{/if}
		</Button>
		<Button type="button" variant="outline" class="flex-1" onclick={download}>
			<Download class="mr-1.5 h-4 w-4" /> Download
		</Button>
	</div>
	<label class="flex items-center gap-2 text-sm">
		<input type="checkbox" bind:checked={saved} class="h-4 w-4 accent-primary" />
		I've saved {codes.length > 1 ? 'them' : 'it'} somewhere safe
	</label>
	<Button type="button" class="w-full" disabled={!saved} onclick={onDone}>Continue</Button>
</div>
