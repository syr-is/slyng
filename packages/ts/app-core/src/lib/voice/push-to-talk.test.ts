// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
	setPushToTalk,
	setPushToTalkKey,
	setPushToTalkReleaseMs
} from '../stores/media-settings.svelte';
import {
	isTalking,
	listenForTalkKey,
	refusedSystemKey,
	setSystemKeyListener
} from './push-to-talk.svelte';

const log: string[] = [];
let hold: (held: boolean) => void = () => {};
let leave: () => void = () => {};

const settle = async () => {
	flushSync();
	await new Promise((done) => setTimeout(done, 5));
};
const join = async () => {
	leave = listenForTalkKey(() => {});
	await settle();
};

beforeEach(() => {
	log.length = 0;
	setPushToTalk(true);
	setPushToTalkKey('F8');
	setPushToTalkReleaseMs(0);
	setSystemKeyListener(async (shortcut, onHeld) => {
		log.push(`+${shortcut}`);
		hold = onHeld;
		return async () => void log.push(`-${shortcut}`);
	});
});

afterEach(async () => {
	leave();
	await settle();
});

it('takes the key for the length of the call', async () => {
	expect(log).toEqual([]);
	await join();
	expect(log).toEqual(['+F8']);
	leave();
	await settle();
	expect(log).toEqual(['+F8', '-F8']);
});

it('follows the settings, and never takes a key people type with', async () => {
	await join();
	setPushToTalkKey('Control+Shift+KeyV');
	await settle();
	setPushToTalkKey('KeyV');
	await settle();
	setPushToTalkKey('F9');
	await settle();
	setPushToTalk(false);
	await settle();
	expect(log).toEqual([
		'+F8',
		'-F8',
		'+Control+Shift+KeyV',
		'-Control+Shift+KeyV',
		'+F9',
		'-F9'
	]);
});

it('keeps the order when leaving and joining at once', async () => {
	await join();
	leave();
	await join();
	expect(log).toEqual(['+F8', '-F8', '+F8']);
});

it('talks while the key is held, wherever the focus goes', async () => {
	await join();
	hold(true);
	expect(isTalking()).toBe(true);
	window.dispatchEvent(new Event('blur'));
	expect(isTalking()).toBe(true);
	hold(false);
	await settle();
	expect(isTalking()).toBe(false);
});

it('says when the system refuses the key, and tries the next one', async () => {
	setSystemKeyListener(async (shortcut) => {
		if (shortcut === 'F8') throw new Error('taken');
		return async () => {};
	});
	await join();
	expect(refusedSystemKey()).toBe('F8');
	setPushToTalkKey('F9');
	await settle();
	expect(refusedSystemKey()).toBeNull();
});
