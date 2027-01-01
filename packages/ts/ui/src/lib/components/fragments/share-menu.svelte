<script lang="ts">
	import { FileVideo, Monitor, MonitorOff } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@slyng/ui/button';
	import * as Popover from '@slyng/ui/popover';
	import {
		isScreenShareSupported,
		ScreenSharePermissionError,
		startScreenShare,
		stopScreenShare
	} from '@slyng/app-core/voice/livekit-engine';
	import { canShareFiles, shareFile } from '@slyng/app-core/voice/shared-file.svelte';

	const { sharing, disabled = false }: { sharing: boolean; disabled?: boolean } = $props();

	const button = 'rounded-full p-2 transition-colors';
	const select =
		'h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm text-foreground';
	const row = 'flex items-center gap-3 text-sm';
	const name = 'w-24 shrink-0 text-muted-foreground';

	let open = $state(false);
	let height = $state(1080);
	let fps = $state(30);
	let rewindable = $state(false);
	let files = $state<HTMLInputElement>();

	async function shareScreen() {
		open = false;
		try {
			await startScreenShare({ height, fps }, rewindable);
		} catch (err) {
			if (err instanceof ScreenSharePermissionError && err.reason === 'denied') {
				toast.info('Screen share cancelled');
			} else {
				toast.error(err instanceof Error ? err.message : 'Screen share failed');
			}
		}
	}

	async function share(file: File | undefined) {
		if (!file) return;
		open = false;
		try {
			await shareFile(file, { height, fps });
		} catch {
			toast.error("Your browser can't play this file");
		}
	}
</script>

{#if sharing}
	<button
		onclick={() => stopScreenShare()}
		class="{button} bg-primary/20 text-primary"
		title="Stop sharing"
	>
		<Monitor class="h-4 w-4" />
	</button>
{:else if isScreenShareSupported() || canShareFiles()}
	<Popover.Root bind:open>
		<Popover.Trigger
			class="{button} text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
			title="Share"
			{disabled}
		>
			<MonitorOff class="h-4 w-4" />
		</Popover.Trigger>
		<Popover.Content side="top" class="w-72 max-w-[calc(100vw-1rem)] gap-2 p-3">
			<label class={row}>
				<span class={name}>Quality</span>
				<select class={select} bind:value={height}>
					{#each [1080, 720, 480] as lines (lines)}
						<option value={lines}>{lines}p</option>
					{/each}
				</select>
			</label>
			<label class={row}>
				<span class={name}>Frame rate</span>
				<select class={select} bind:value={fps}>
					{#each [60, 30, 15] as rate (rate)}
						<option value={rate}>{rate} fps</option>
					{/each}
				</select>
			</label>
			{#if isScreenShareSupported()}
				<label class="flex min-h-9 items-center justify-between gap-3 text-sm">
					<span class="text-muted-foreground">Let viewers rewind your screen</span>
					<input
						type="checkbox"
						bind:checked={rewindable}
						class="h-4 w-4 shrink-0 cursor-pointer accent-primary"
					/>
				</label>
				<Button onclick={shareScreen}><Monitor /> Share your screen</Button>
			{/if}
			{#if canShareFiles()}
				<Button variant="outline" onclick={() => files?.click()}>
					<FileVideo /> Share a video file
				</Button>
				<input
					bind:this={files}
					type="file"
					accept="video/*,.mkv"
					class="hidden"
					onchange={(e) => {
						void share(e.currentTarget.files?.[0]);
						e.currentTarget.value = '';
					}}
				/>
			{/if}
		</Popover.Content>
	</Popover.Root>
{/if}
