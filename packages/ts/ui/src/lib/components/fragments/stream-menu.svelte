<script lang="ts">
	import { Settings2 } from '@lucide/svelte';
	import * as Popover from '@slyng/ui/popover';
	import {
		getFit,
		setFit,
		type StreamFit,
		type ViewedStream
	} from '@slyng/app-core/voice/stream-viewer.svelte';
	import { getSharedVolume, setSharedVolume } from '@slyng/app-core/voice/livekit-engine';

	const {
		did,
		stream,
		class: className = ''
	}: {
		did: string;
		/** Missing when someone just shares their screen, which has no versions. */
		stream: ViewedStream | null;
		class?: string;
	} = $props();

	const video = $derived(stream?.manifest?.video ?? []);
	const audio = $derived(stream?.manifest?.audio ?? []);
	const subtitles = $derived(stream?.manifest?.subtitles ?? []);

	const KINDS: Record<string, string> = {
		commentary: 'commentary',
		description: 'audio description',
		dub: 'dubbed',
		captions: 'captions',
		forced: 'forced'
	};
	const languages = new Intl.DisplayNames(undefined, { type: 'language', fallback: 'none' });

	/** Its own name if it has one, and what makes it different. */
	function nameOf(track: { language: string; label: string; kind: string }, i: number): string {
		let language: string | undefined;
		try {
			language = track.language === 'und' ? undefined : languages.of(track.language);
		} catch {
			// The streamer made up a language.
		}
		const name = track.label || language || `Track ${i + 1}`;
		return KINDS[track.kind] ? `${name} (${KINDS[track.kind]})` : name;
	}

	const select =
		'h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm text-foreground';
	const row = 'flex items-center gap-3';
	const name = 'w-20 shrink-0 text-muted-foreground';
</script>

<Popover.Root>
	<Popover.Trigger
		class="rounded bg-black/50 p-1 text-white {className}"
		title="Picture and sound"
		aria-label="Picture and sound"
	>
		<Settings2 class="h-4 w-4" />
	</Popover.Trigger>
	<Popover.Content align="end" class="w-80 max-w-[calc(100vw-1rem)] gap-2 p-3">
		{#if stream && video.length}
			<label class={row}>
				<span class={name}>Quality</span>
				<select
					class={select}
					value={stream.choice.quality && stream.qualities.includes(stream.choice.quality)
						? stream.choice.quality
						: ''}
					onchange={(e) => stream.setPicture({ quality: e.currentTarget.value || null })}
				>
					<option value="">Auto{stream.picture ? ` (${stream.picture.height}p)` : ''}</option>
					{#each stream.qualities as quality (quality)}
						<option value={quality}>{quality}</option>
					{/each}
				</select>
			</label>
			<label class={row}>
				<span class={name}>Format</span>
				<select
					class={select}
					value={stream.formats.some((f) => f.name === stream.choice.format)
						? stream.choice.format
						: ''}
					onchange={(e) => stream.setPicture({ format: e.currentTarget.value || null })}
				>
					<option value="">Auto</option>
					{#each stream.formats as format (format.name)}
						<option value={format.name} disabled={!format.playable}>
							{format.name}{format.playable ? '' : " (your app can't play it)"}
						</option>
					{/each}
				</select>
			</label>
		{/if}
		{#if stream && audio.length > 1}
			<label class={row}>
				<span class={name}>Sound</span>
				<select
					class={select}
					value={stream.sound}
					onchange={(e) => stream.setSound(e.currentTarget.value)}
				>
					{#each audio as track, i (track.track)}
						<option value={track.track}>{nameOf(track, i)}</option>
					{/each}
				</select>
			</label>
		{/if}
		{#if stream && subtitles.length}
			<label class={row}>
				<span class={name}>Subtitles</span>
				<select
					class={select}
					value={stream.subtitles ?? ''}
					onchange={(e) => stream.setSubtitles(e.currentTarget.value || null)}
				>
					<option value="">Off</option>
					{#each subtitles as track, i (track.id)}
						<option value={track.id}>{nameOf(track, i)}</option>
					{/each}
				</select>
			</label>
		{/if}
		{#if !stream || video.length}
			<label class={row}>
				<span class={name}>Display</span>
				<select
					class={select}
					value={getFit()}
					onchange={(e) => setFit(e.currentTarget.value as StreamFit)}
				>
					<option value="contain">Fit, with bars</option>
					<option value="cover">Fill, cuts off the edges</option>
					<option value="fill">Stretch</option>
				</select>
			</label>
		{/if}
		<label class="{row} h-9">
			<span class={name}>Volume</span>
			<input
				type="range"
				min="0"
				max="1"
				step="0.05"
				class="min-w-0 flex-1 accent-primary"
				value={getSharedVolume(did)}
				oninput={(e) => setSharedVolume(did, e.currentTarget.valueAsNumber)}
			/>
		</label>
	</Popover.Content>
</Popover.Root>
