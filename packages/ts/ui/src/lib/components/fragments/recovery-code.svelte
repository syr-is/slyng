<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import { Check, Copy, Download } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';

	const { code, onDone }: { code: string; onDone: () => void } = $props();

	let saved = $state(false);
	let copied = $state(false);

	async function copy() {
		try {
			await navigator.clipboard.writeText(code);
			copied = true;
		} catch {
			toast.error("Couldn't copy it. Select the code and copy it yourself.");
		}
	}

	function download() {
		const text = `Slyng recovery code for ${window.location.host}\n\n${code}\n`;
		const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = 'slyng-recovery-code.txt';
		link.click();
		URL.revokeObjectURL(url);
	}
</script>

<div class="space-y-4">
	<div class="space-y-1">
		<h2 class="text-lg font-semibold">Save your recovery code</h2>
		<p class="text-sm text-muted-foreground">
			If you forget your password, this code is the only way back into your account. Nobody else can
			reset it for you, including whoever runs this server. It won't be shown again.
		</p>
	</div>
	<code
		data-testid="recovery-code"
		class="block select-all rounded-md border border-border bg-muted px-3 py-4 text-center font-mono text-sm leading-relaxed"
	>
		{code}
	</code>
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
		I've saved it somewhere safe
	</label>
	<Button type="button" class="w-full" disabled={!saved} onclick={onDone}>Continue</Button>
</div>
