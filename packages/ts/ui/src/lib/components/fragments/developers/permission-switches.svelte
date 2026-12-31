<script lang="ts">
	import { ALL_PERMISSIONS, Permissions } from '@slyng/types';
	import { PERMISSION_LABELS } from './permission-labels.js';
	import SwitchRow from './switch-row.svelte';

	const {
		value,
		shown = ALL_PERMISSIONS,
		grantable = ALL_PERMISSIONS,
		onChange
	}: {
		value: bigint;
		/** Which ones to list. */
		shown?: bigint;
		/** The rest can't be turned on. */
		grantable?: bigint;
		onChange: (value: bigint) => void;
	} = $props();

	const rows = $derived(
		(Object.keys(PERMISSION_LABELS) as (keyof typeof Permissions)[])
			.map((key) => ({ key, flag: Permissions[key] }))
			.filter(({ flag }) => shown & flag)
	);
</script>

<div class="divide-y divide-border rounded-lg border border-border bg-card px-3">
	{#each rows as { key, flag } (key)}
		{@const locked = !(grantable & flag)}
		<SwitchRow
			label={PERMISSION_LABELS[key]}
			hint={locked ? "You can't give this one here" : undefined}
			checked={!!(value & flag)}
			disabled={locked}
			onChange={(on) => onChange(on ? value | flag : value & ~flag)}
		/>
	{/each}
</div>
