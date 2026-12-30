/** Letters and symbols pressed in a text box are typing, not talking. */
export function isTyping(
	event: Pick<KeyboardEvent, 'key' | 'target' | 'ctrlKey' | 'altKey' | 'metaKey'>
): boolean {
	const el = event.target as Partial<HTMLElement> | null;
	const inText = !!el?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? '');
	// Windows reports AltGr, which types symbols, as Ctrl and Alt together.
	const command = (event.ctrlKey || event.metaKey) && !event.altKey;
	return inText && !command && [...event.key].length === 1;
}

/**
 * A talk key is a `KeyboardEvent.code`, after any modifiers held with it:
 * `F8`, `ShiftRight`, `Control+Shift+KeyV`.
 */
const MODIFIERS = {
	Control: 'ctrlKey',
	Alt: 'altKey',
	Shift: 'shiftKey',
	Meta: 'metaKey'
} as const;
type Modifier = keyof typeof MODIFIERS;
type Press = Pick<KeyboardEvent, 'code' | (typeof MODIFIERS)[Modifier]>;

export const isModifier = (code: string) => /^(Control|Alt|Shift|Meta)(Left|Right)$/.test(code);

function split(talkKey: string): { modifiers: Modifier[]; code: string } {
	const parts = talkKey.split('+');
	const code = parts.pop() ?? '';
	return { modifiers: parts.filter((m): m is Modifier => m in MODIFIERS), code };
}

export function talkKeyFrom(event: Press): string {
	if (isModifier(event.code)) return event.code;
	const held = (Object.keys(MODIFIERS) as Modifier[]).filter((m) => event[MODIFIERS[m]]);
	return [...held, event.code].join('+');
}

export function startsTalking(talkKey: string, event: Press): boolean {
	const { modifiers, code } = split(talkKey);
	return event.code === code && modifiers.every((m) => event[MODIFIERS[m]]);
}

/** Any key of the combination: macOS sends no key-up for a letter held with Command. */
export function endsTalking(talkKey: string, event: Pick<KeyboardEvent, 'code'>): boolean {
	const { modifiers, code } = split(talkKey);
	return event.code === code || modifiers.some((m) => event.code.startsWith(m));
}

/**
 * The shortcut to register with the system, or null if the key should only
 * work in our own window. Registering takes the key away from every other
 * app, so that's limited to keys nobody types with: function keys, and
 * combinations with Shift and either Ctrl or Command.
 */
export function systemShortcut(talkKey: string): string | null {
	const { modifiers, code } = split(talkKey);
	const has = (m: Modifier) => modifiers.includes(m);
	const functionKey = /^F([1-9]|1\d|2[0-4])$/.test(code);
	const combination =
		has('Shift') &&
		(has('Control') || has('Meta')) &&
		/^(Key[A-Z]|Digit\d|Numpad\d|Arrow(Up|Down|Left|Right)|Space|Backquote)$/.test(code);
	if (!functionKey && !combination) return null;
	return [...modifiers.map((m) => (m === 'Meta' ? 'Super' : m)), code].join('+');
}

const NAMES: Record<string, string> = {
	Control: 'Ctrl',
	Meta: 'Command',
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

export function keyName(talkKey: string): string {
	return talkKey
		.split('+')
		.map(
			(part) =>
				NAMES[part] ??
				part.replace(/^(Key|Digit)/, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2')
		)
		.join(' + ');
}
