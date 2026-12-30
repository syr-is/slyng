import { describe, expect, it } from 'vitest';
import {
	endsTalking,
	isTyping,
	keyName,
	startsTalking,
	systemShortcut,
	talkKeyFrom
} from './talk-key';

const none = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
const press = (key: string, target: object, modifiers: Partial<typeof none> = {}) => ({
	key,
	target: target as EventTarget,
	...none,
	...modifiers
});
const key = (code: string, modifiers: Partial<typeof none> = {}) => ({
	code,
	...none,
	...modifiers
});

describe('isTyping', () => {
	it('leaves letters alone in text boxes only', () => {
		expect(isTyping(press('v', { tagName: 'INPUT' }))).toBe(true);
		expect(isTyping(press('`', { tagName: 'DIV', isContentEditable: true }))).toBe(true);
		expect(isTyping(press('v', { tagName: 'BODY' }))).toBe(false);
		expect(isTyping(press('F8', { tagName: 'INPUT' }))).toBe(false);
	});

	it('knows a shortcut from a symbol', () => {
		const box = { tagName: 'TEXTAREA' };
		expect(isTyping(press('V', box, { shiftKey: true }))).toBe(true);
		expect(isTyping(press('V', box, { ctrlKey: true, shiftKey: true }))).toBe(false);
		expect(isTyping(press('€', box, { ctrlKey: true, altKey: true }))).toBe(true);
	});
});

describe('talk key', () => {
	it('records the modifiers held with a key, or one on its own', () => {
		expect(talkKeyFrom(key('F8'))).toBe('F8');
		expect(talkKeyFrom(key('ShiftRight', { shiftKey: true }))).toBe('ShiftRight');
		expect(talkKeyFrom(key('KeyV', { shiftKey: true, ctrlKey: true }))).toBe('Control+Shift+KeyV');
	});

	it('starts with the whole combination and ends with any part of it', () => {
		const combo = 'Control+Shift+KeyV';
		expect(startsTalking(combo, key('KeyV', { ctrlKey: true, shiftKey: true }))).toBe(true);
		expect(startsTalking(combo, key('KeyV', { shiftKey: true }))).toBe(false);
		expect(startsTalking('Backquote', key('Backquote', { shiftKey: true }))).toBe(true);
		expect(endsTalking(combo, key('KeyV'))).toBe(true);
		expect(endsTalking(combo, key('ControlLeft'))).toBe(true);
		expect(endsTalking(combo, key('AltLeft'))).toBe(false);
	});
});

describe('systemShortcut', () => {
	it('takes function keys and combinations nobody types', () => {
		expect(
			['F8', 'F24', 'Shift+F1', 'Control+Shift+KeyV', 'Shift+Meta+Space'].map(systemShortcut)
		).toEqual(['F8', 'F24', 'Shift+F1', 'Control+Shift+KeyV', 'Shift+Super+Space']);
	});

	it('leaves every other key to the app in front', () => {
		const typed = ['KeyV', 'Backquote', 'Space', 'ShiftRight', 'Shift+KeyV', 'Control+KeyC'];
		const others = ['Alt+KeyA', 'Control+Alt+KeyE', 'Meta+KeyQ', 'F25', 'Control+Shift+Lang1'];
		for (const k of [...typed, ...others]) expect(systemShortcut(k), k).toBeNull();
	});
});

describe('keyName', () => {
	it('reads like a key', () => {
		expect(['KeyV', 'Digit4', 'F8', 'ShiftRight', 'ArrowUp', 'Numpad0', 'Control+Shift+KeyV'].map(keyName)).toEqual([
			'V',
			'4',
			'F8',
			'Right Shift',
			'Arrow Up',
			'Numpad 0',
			'Ctrl + Shift + V'
		]);
	});
});
