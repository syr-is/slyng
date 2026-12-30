import { getMediaSettings } from '../stores/media-settings.svelte';
import { endsTalking, isTyping, startsTalking, systemShortcut } from './talk-key';

/**
 * Whether the talk key or the on-screen button is held. The call engine
 * decides what that means for the microphone; this only tracks the holding.
 */

type Source = 'key' | 'button' | 'system';

/**
 * Listens for a key in every app, and resolves to the way to stop. Only the
 * desktop app can, so it passes this in. It tells the person if it fails.
 */
export type SystemKeyListener = (
	shortcut: string,
	onHeld: (held: boolean) => void
) => Promise<() => Promise<void>>;

let systemKey = $state.raw<SystemKeyListener | null>(null);

export function setSystemKeyListener(listener: SystemKeyListener) {
	systemKey = listener;
}

export const hasSystemKey = () => systemKey !== null;

/** The shortcut the system wouldn't give us, most likely as another app has it. */
let refused = $state<string | null>(null);
export const refusedSystemKey = () => refused;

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

/** Stops at once. */
export function stopTalking() {
	held.clear();
	setTalking(false);
}

/** The key-up never arrives if the window loses focus, unless it's the system's. */
function loseFocus() {
	held.delete('key');
	held.delete('button');
	if (!held.size) setTalking(false);
}

// One at a time and in order, across calls too, so leaving one call can't
// take away the key the next has just asked for.
let systemQueue: Promise<void> = Promise.resolve();
let stopSystemKey: (() => Promise<void>) | null = null;

function useSystemKey(listen: SystemKeyListener, shortcut: string | null) {
	systemQueue = systemQueue
		.then(async () => {
			const stop = stopSystemKey;
			stopSystemKey = null;
			await stop?.();
			releaseToTalk('system');
			refused = null;
			if (!shortcut) return;
			stopSystemKey = await listen(shortcut, (down) =>
				down ? holdToTalk('system') : releaseToTalk('system')
			);
		})
		.catch(() => {
			refused = shortcut;
		});
}

function followSystemKey(): () => void {
	const listen = systemKey;
	if (!listen) return () => {};
	const stop = $effect.root(() => {
		$effect(() =>
			useSystemKey(listen, settings.pushToTalk ? systemShortcut(settings.pushToTalkKey) : null)
		);
	});
	return () => {
		stop();
		useSystemKey(listen, null);
	};
}

/** Listen for the key while in a call. Returns the way to stop. */
export function listenForTalkKey(changed: () => void): () => void {
	onChange = changed;
	const down = (e: KeyboardEvent) => {
		if (!settings.pushToTalk || !startsTalking(settings.pushToTalkKey, e) || isTyping(e)) return;
		e.preventDefault();
		if (!e.repeat) holdToTalk('key');
	};
	const up = (e: KeyboardEvent) => {
		if (!held.has('key') || !endsTalking(settings.pushToTalkKey, e)) return;
		e.preventDefault();
		releaseToTalk('key');
	};
	const hidden = () => document.hidden && loseFocus();
	window.addEventListener('keydown', down, true);
	window.addEventListener('keyup', up, true);
	window.addEventListener('blur', loseFocus);
	document.addEventListener('visibilitychange', hidden);
	const stopFollowing = followSystemKey();
	return () => {
		stopFollowing();
		window.removeEventListener('keydown', down, true);
		window.removeEventListener('keyup', up, true);
		window.removeEventListener('blur', loseFocus);
		document.removeEventListener('visibilitychange', hidden);
		onChange = null;
		stopTalking();
	};
}
