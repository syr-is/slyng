<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import {
		getMediaSettings,
		setPushToTalk,
		setPushToTalkKey,
		setPushToTalkReleaseMs
	} from '@slyng/app-core/stores/media-settings.svelte';
	import { applyMic } from '@slyng/app-core/voice/livekit-engine';
	import {
		hasSystemKey,
		refusedSystemKey,
		stopTalking
	} from '@slyng/app-core/voice/push-to-talk.svelte';
	import {
		isModifier,
		keyName,
		systemShortcut,
		talkKeyFrom
	} from '@slyng/app-core/voice/talk-key';

	const settings = getMediaSettings();
	const DELAYS = [0, 100, 200, 500, 1000];
	let choosing = $state(false);
	const shortcut = $derived(hasSystemKey() ? systemShortcut(settings.pushToTalkKey) : null);
	const refused = $derived(shortcut !== null && shortcut === refusedSystemKey());

	function toggle(on: boolean) {
		setPushToTalk(on);
		stopTalking();
		applyMic();
	}

	function chooseKey(event: KeyboardEvent) {
		if (!choosing) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		// A modifier may be the start of a combination. It counts by itself
		// once it's let go.
		if (event.type === 'keydown' && isModifier(event.code)) return;
		choosing = false;
		if (event.code && event.code !== 'Escape') {
			stopTalking();
			setPushToTalkKey(talkKeyFrom(event));
		}
	}
</script>

<svelte:window
	onkeydowncapture={chooseKey}
	onkeyupcapture={(e) => isModifier(e.code) && chooseKey(e)}
/>

<section class="mb-6 space-y-3">
	<label class="flex items-center justify-between gap-4">
		<span>
			<span class="block text-sm font-medium">Push to talk</span>
			<span class="block text-xs text-muted-foreground">
				Your microphone stays off in calls until you hold a key or the on-screen button.
			</span>
		</span>
		<input
			type="checkbox"
			checked={settings.pushToTalk}
			onchange={(e) => toggle(e.currentTarget.checked)}
			class="h-4 w-4 shrink-0 cursor-pointer accent-primary"
		/>
	</label>

	{#if settings.pushToTalk}
		<div class="flex items-center justify-between gap-4">
			<span class="text-sm">Key</span>
			<Button
				size="sm"
				variant="outline"
				aria-label="Push to talk key: {keyName(settings.pushToTalkKey)}"
				onclick={() => (choosing = true)}
				onblur={() => (choosing = false)}
			>
				{choosing ? 'Press a key…' : keyName(settings.pushToTalkKey)}
			</Button>
		</div>
		<label class="flex items-center justify-between gap-4">
			<span class="text-sm">Keep listening after you let go</span>
			<select
				value={settings.pushToTalkReleaseMs}
				onchange={(e) => setPushToTalkReleaseMs(Number(e.currentTarget.value))}
				class="h-8 rounded-md border border-input bg-background px-2 text-sm"
			>
				{#each DELAYS as ms (ms)}
					<option value={ms}>{ms === 0 ? 'Not at all' : `${ms / 1000} seconds`}</option>
				{/each}
			</select>
		</label>
		<p class="text-xs text-muted-foreground">
			{#if refused}
				Another app is using {keyName(settings.pushToTalkKey)}, so it only works while Slyng is in
				front.
			{:else if shortcut}
				{keyName(settings.pushToTalkKey)} works in every app while you're in a call. Until you leave,
				other apps won't get it.
			{:else}
				The key works while Slyng is in front. Letters and symbols type as usual in a text box, so
				choose something like F8 or Right Shift to talk while you write.
				{#if hasSystemKey()}
					To talk from any app, choose a function key, or a key with Ctrl and Shift.
				{/if}
			{/if}
		</p>
	{/if}
</section>
