import { getMediaSettings } from '../stores/media-settings.svelte';
import { isTyping } from './talk-key';

/**
 * Whether the talk key or the on-screen button is held. The call engine
 * decides what that means for the microphone; this only tracks the holding.
 */

type Source = 'key' | 'button';

const settings = getMediaSettings();
const held = new Set<Source>();
let talking = $state(false);
let releaseTimer: ReturnType<typeof setTimeout> | null = null;
let onChange: (() => void) | null = null;

export const isTalking = () => talking;

function setTalking(next: boolean) {
	if (releaseTimer) clearTimeout(releaseTimer);
	releaseTimer = null;
	if (talking === next) return;
	talking = next;
	onChange?.();
}

export function holdToTalk(source: Source) {
	if (!onChange || !settings.pushToTalk) return;
	held.add(source);
	setTalking(true);
}

/** Stops after the release delay, so the end of a word isn't cut off. */
export function releaseToTalk(source: Source) {
	if (!held.delete(source) || held.size > 0) return;
	if (releaseTimer) clearTimeout(releaseTimer);
	releaseTimer = setTimeout(() => setTalking(false), settings.pushToTalkReleaseMs);
}

/** Stops at once. The key-up never arrives if the window loses focus. */
export function stopTalking() {
	held.clear();
	setTalking(false);
}

/** Listen for the key while in a call. Returns the way to stop. */
export function listenForTalkKey(changed: () => void): () => void {
	onChange = changed;
	const down = (e: KeyboardEvent) => {
		if (!settings.pushToTalk || e.code !== settings.pushToTalkKey || isTyping(e)) return;
		e.preventDefault();
		if (!e.repeat) holdToTalk('key');
	};
	const up = (e: KeyboardEvent) => {
		if (e.code !== settings.pushToTalkKey || !held.has('key')) return;
		e.preventDefault();
		releaseToTalk('key');
	};
	const hidden = () => document.hidden && stopTalking();
	window.addEventListener('keydown', down, true);
	window.addEventListener('keyup', up, true);
	window.addEventListener('blur', stopTalking);
	document.addEventListener('visibilitychange', hidden);
	return () => {
		window.removeEventListener('keydown', down, true);
		window.removeEventListener('keyup', up, true);
		window.removeEventListener('blur', stopTalking);
		document.removeEventListener('visibilitychange', hidden);
		onChange = null;
		stopTalking();
	};
}
