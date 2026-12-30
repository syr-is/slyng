import { describe, expect, it } from 'vitest';
import { isTyping, keyName } from './talk-key';

const press = (key: string, target: object) => ({
	key,
	target: target as EventTarget
});

describe('isTyping', () => {
	it('leaves letters alone in text boxes only', () => {
		expect(isTyping(press('v', { tagName: 'INPUT' }))).toBe(true);
		expect(isTyping(press('`', { tagName: 'DIV', isContentEditable: true }))).toBe(true);
		expect(isTyping(press('v', { tagName: 'BODY' }))).toBe(false);
		expect(isTyping(press('F8', { tagName: 'INPUT' }))).toBe(false);
	});
});

describe('keyName', () => {
	it('reads like a key', () => {
		expect(['KeyV', 'Digit4', 'F8', 'ShiftRight', 'ArrowUp', 'Numpad0'].map(keyName)).toEqual([
			'V',
			'4',
			'F8',
			'Right Shift',
			'Arrow Up',
			'Numpad 0'
		]);
	});
});
