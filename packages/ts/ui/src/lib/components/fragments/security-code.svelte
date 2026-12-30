<script lang="ts">
	const { code, ...rest }: { code: string[]; 'data-testid'?: string } = $props();
</script>

<div
	class="grid gap-x-4 gap-y-2 rounded-lg border bg-muted px-4 py-3 text-center font-mono text-lg
		{code.length === 4 ? 'grid-cols-4' : 'grid-cols-3'}"
	{...rest}
>
	{#each code as group, i (i)}<span>{group}</span>{/each}
</div>
