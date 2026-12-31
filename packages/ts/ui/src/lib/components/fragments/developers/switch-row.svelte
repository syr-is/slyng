<script lang="ts">
	import { tick } from 'svelte';

	const {
		label,
		hint,
		checked,
		disabled = false,
		onChange
	}: {
		label: string;
		hint?: string;
		checked: boolean;
		disabled?: boolean;
		onChange: (checked: boolean) => void;
	} = $props();

	/** Shows what is so, not what was asked for: saving it can fail. */
	async function change(input: HTMLInputElement) {
		onChange(input.checked);
		await tick();
		input.checked = checked;
	}
</script>

<label class="flex min-h-11 items-center justify-between gap-4 py-1.5">
	<span class="min-w-0">
		<span class="block text-sm" class:text-muted-foreground={disabled}>{label}</span>
		{#if hint}<span class="block text-xs text-muted-foreground">{hint}</span>{/if}
	</span>
	<input
		type="checkbox"
		role="switch"
		{checked}
		{disabled}
		onchange={(e) => change(e.currentTarget)}
		class="relative h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-muted-foreground/40 transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-4 before:rounded-full before:bg-background before:transition-transform checked:bg-primary checked:before:translate-x-4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
	/>
</label>
