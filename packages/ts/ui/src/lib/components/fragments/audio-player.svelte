<script lang="ts" module>
	/** Only one plays at a time. */
	let playing: HTMLAudioElement | null = null;
</script>

<script lang="ts">
	// A sound in a message. An encrypted one is only fetched once somebody presses play.
	import { LoaderCircle, Pause, Play } from '@lucide/svelte';
	import { onDestroy } from 'svelte';
	import { open } from '@slyng/app-core/encryption/files.svelte';
	import type { Attachment } from '@slyng/app-core/upload/upload-client';
	import { formatLength } from '@slyng/app-core/utils/date';
	import { formatBytes, proxied } from '@slyng/app-core/utils/proxy';
	import FileList from './file-list.svelte';

	const { file }: { file: Attachment } = $props();

	let audio = $state<HTMLAudioElement | null>(null);
	let opened = $state<string | null>(null);
	let paused = $state(true);
	let busy = $state(false);
	let broken = $state(false);
	let time = $state(0);
	let length = $state(0);
	const src = $derived(file.key ? opened : proxied(file.url));
	const known = $derived(Number.isFinite(length) && length > 0);

	onDestroy(() => {
		if (playing === audio) playing = null;
		if (opened) URL.revokeObjectURL(opened);
	});

	async function toggle() {
		if (!audio || busy) return;
		if (!paused) return audio.pause();
		busy = true;
		try {
			if (file.key && !opened) {
				opened = await open(file, file.mime_type);
				audio.src = opened;
			}
			if (playing !== audio) playing?.pause();
			playing = audio;
			await audio.play();
		} catch (err) {
			// Pausing while it still loads isn't a failure, nor is a browser that wants another press.
			const name = err instanceof DOMException ? err.name : '';
			if (name !== 'AbortError' && name !== 'NotAllowedError') broken = true;
		}
		busy = false;
	}
</script>

{#if broken}
	<!-- The browser can't play it, but other programs may. -->
	<FileList files={[file]} />
{:else}
	<div
		class="mt-1 flex w-full max-w-sm items-center gap-3 rounded-xl border border-border bg-card p-2.5 pr-4"
		role="group"
		aria-label="Sound: {file.filename}"
	>
		<button
			type="button"
			class="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
			aria-label={paused ? 'Play' : 'Pause'}
			onclick={toggle}
		>
			{#if busy}
				<LoaderCircle class="size-5 animate-spin" />
			{:else if paused}
				<Play class="ml-0.5 size-5 fill-current" />
			{:else}
				<Pause class="size-5 fill-current" />
			{/if}
		</button>
		<div class="min-w-0 flex-1">
			<div class="flex items-baseline gap-3 text-sm">
				<span class="min-w-0 flex-1 truncate font-medium">{file.filename}</span>
				<span class="shrink-0 text-xs text-muted-foreground tabular-nums">
					{#if known}
						{time > 0 ? `${formatLength(time)} / ` : ''}{formatLength(length)}
					{:else}
						{formatBytes(file.size)}
					{/if}
				</span>
			</div>
			<input
				type="range"
				min="0"
				max={known ? length : 1}
				step="0.1"
				value={time}
				disabled={!known}
				class="block h-5 w-full cursor-pointer accent-primary disabled:cursor-default disabled:opacity-50 tap:h-7"
				aria-label="Position"
				aria-valuetext={known ? `${formatLength(time)} of ${formatLength(length)}` : undefined}
				oninput={(e) => {
					if (audio) audio.currentTime = e.currentTarget.valueAsNumber;
				}}
			/>
		</div>
		<audio
			bind:this={audio}
			{src}
			preload="metadata"
			onloadedmetadata={(e) => (length = e.currentTarget.duration)}
			ondurationchange={(e) => (length = e.currentTarget.duration)}
			ontimeupdate={(e) => (time = e.currentTarget.currentTime)}
			onplay={() => (paused = false)}
			onpause={() => (paused = true)}
			onended={(e) => {
				e.currentTarget.currentTime = 0;
				time = 0;
			}}
			onerror={() => {
				if (src) broken = true;
			}}
		></audio>
	</div>
{/if}
