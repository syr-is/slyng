<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Mic } from '@lucide/svelte';
	import { cn } from '@slyng/ui/utils';
	import { getMediaSettings } from '@slyng/app-core/stores/media-settings.svelte';
	import {
		holdToTalk,
		isTalking,
		releaseToTalk,
		stopTalking
	} from '@slyng/app-core/voice/push-to-talk.svelte';
	import { getVoiceState } from '@slyng/app-core/voice/voice-state.svelte';

	const { class: className = '' }: { class?: string } = $props();

	const settings = getMediaSettings();
	const voice = getVoiceState();
	const talking = $derived(isTalking() && !voice.selfMute);
	let pressed = false;

	function press() {
		pressed = true;
		holdToTalk('button');
	}
	function release() {
		if (!pressed) return;
		pressed = false;
		releaseToTalk('button');
	}
	const isPressKey = (e: KeyboardEvent) => e.key === ' ' || e.key === 'Enter';

	// The button can vanish under a finger, and then no release event comes.
	onDestroy(() => pressed && stopTalking());
</script>

{#if voice.inVoice && settings.pushToTalk}
	<button
		type="button"
		disabled={voice.selfMute}
		onpointerdown={(e) => {
			e.currentTarget.setPointerCapture(e.pointerId);
			press();
		}}
		onpointerup={release}
		onpointercancel={release}
		onlostpointercapture={release}
		onkeydown={(e) => {
			if (!isPressKey(e)) return;
			e.preventDefault();
			if (!e.repeat) press();
		}}
		onkeyup={(e) => isPressKey(e) && release()}
		onblur={release}
		oncontextmenu={(e) => e.preventDefault()}
		class={cn(
			'flex w-full touch-none select-none items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors [-webkit-touch-callout:none] disabled:opacity-50',
			talking ? 'bg-green-600 text-white' : 'bg-secondary text-secondary-foreground',
			className
		)}
	>
		<Mic class="h-4 w-4" aria-hidden="true" />
		{voice.selfMute ? 'Muted' : talking ? 'Transmitting' : 'Hold to talk'}
	</button>
{/if}
