<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import { Check, Copy } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';

	const { text, label }: { text: string; label: string } = $props();
	let copied = $state(false);

	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
		} catch {
			toast.error("Couldn't copy. Select the text and copy it yourself.");
		}
	}
</script>

<div class="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-2 pl-3">
	<pre class="min-w-0 flex-1 overflow-x-auto py-1.5 font-mono text-xs leading-5">{text}</pre>
	<Button variant="ghost" size="icon" class="size-9" onclick={copy} aria-label="Copy {label}">
		{#if copied}<Check />{:else}<Copy />{/if}
	</Button>
</div>
