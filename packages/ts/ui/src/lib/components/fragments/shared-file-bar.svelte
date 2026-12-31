<script lang="ts">
	import { Pause, Play } from '@lucide/svelte';
	import { getSharedFile } from '@slyng/app-core/voice/shared-file.svelte';

	const file = $derived(getSharedFile());

	function clock(seconds: number): string {
		const [h, m, s] = [seconds / 3600, (seconds / 60) % 60, seconds % 60].map(Math.floor);
		const tail = `${m}:${String(s).padStart(2, '0')}`;
		return h ? `${h}:${tail.padStart(5, '0')}` : tail;
	}
</script>

{#if file}
	<div class="mb-2 px-1" role="group" aria-label="Shared video">
		<p class="truncate text-xs">{file.name}</p>
		<div class="flex items-center gap-2 text-xs text-muted-foreground">
			<button
				onclick={() => file.toggle()}
				class="rounded p-1 hover:bg-accent hover:text-foreground"
				title={file.paused ? 'Play' : 'Pause'}
			>
				{#if file.paused}<Play class="h-4 w-4" />{:else}<Pause class="h-4 w-4" />{/if}
			</button>
			<input
				type="range"
				aria-label="Position"
				min="0"
				max={file.duration}
				step="1"
				class="min-w-0 flex-1 accent-primary"
				value={file.position}
				onchange={(e) => file.seek(e.currentTarget.valueAsNumber)}
			/>
			<span class="tabular-nums">{clock(file.position)}</span>
		</div>
	</div>
{/if}
