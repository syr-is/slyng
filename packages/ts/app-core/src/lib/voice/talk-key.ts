/** Letters and symbols pressed in a text box are typing, not talking. */
export function isTyping(event: Pick<KeyboardEvent, 'key' | 'target'>): boolean {
	const el = event.target as Partial<HTMLElement> | null;
	const inText = !!el?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? '');
	return inText && [...event.key].length === 1;
}

const NAMES: Record<string, string> = {
	Backquote: '`',
	Space: 'Space',
	ControlLeft: 'Left Ctrl',
	ControlRight: 'Right Ctrl',
	ShiftLeft: 'Left Shift',
	ShiftRight: 'Right Shift',
	AltLeft: 'Left Alt',
	AltRight: 'Right Alt',
	MetaLeft: 'Left Command',
	MetaRight: 'Right Command'
};

export function keyName(code: string): string {
	return NAMES[code] ?? code.replace(/^(Key|Digit)/, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2');
}
