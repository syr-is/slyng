<script lang="ts">
	// The files of a message that aren't shown themselves, as rows of one card.
	import { Download, LoaderCircle } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { downloadFile } from '@slyng/app-core/encryption/files.svelte';
	import type { Attachment } from '@slyng/app-core/upload/upload-client';
	import { formatBytes } from '@slyng/app-core/utils/proxy';
	import { fileKind } from './file-kind';

	const { files }: { files: Attachment[] } = $props();

	/** By place: the same file can be in there twice. */
	let busy = $state<number | 'all' | null>(null);

	async function get(which: number | 'all') {
		if (busy !== null) return;
		busy = which;
		const wanted = which === 'all' ? files : [files[which]];
		const failed: string[] = [];
		for (const file of wanted) await downloadFile(file).catch(() => failed.push(file.filename));
		if (failed.length) toast.error(`Couldn't download ${failed.join(', ')}`);
		busy = null;
	}
</script>

{#if files.length}
	<div
		class="mt-1 w-full max-w-sm divide-y divide-border overflow-hidden rounded-xl border border-border bg-card"
	>
		{#each files as file, i (i)}
			{@const { label, color } = fileKind(file.filename)}
			<button
				type="button"
				class="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left transition-colors outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
				aria-label="Download {file.filename}, {formatBytes(file.size)}"
				onclick={() => get(i)}
			>
				<span
					class="flex h-8 w-11 shrink-0 items-center justify-center rounded-lg text-[11px] font-semibold {color}"
					>{label}</span
				>
				<span class="min-w-0 flex-1">
					<span class="block truncate text-sm font-medium">{file.filename}</span>
					<span class="block text-xs text-muted-foreground">{formatBytes(file.size)}</span>
				</span>
				{#if busy === i || busy === 'all'}
					<LoaderCircle class="size-4 shrink-0 animate-spin text-muted-foreground" />
				{:else}
					<Download class="size-4 shrink-0 text-muted-foreground" />
				{/if}
			</button>
		{/each}
		{#if files.length > 1}
			<button
				type="button"
				disabled={busy !== null}
				class="flex min-h-10 w-full items-center px-3 text-sm font-medium text-primary transition-colors outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-60 tap:min-h-11"
				onclick={() => get('all')}>Download all {files.length}</button
			>
		{/if}
	</div>
{/if}
