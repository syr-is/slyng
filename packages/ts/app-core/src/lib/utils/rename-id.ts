import { WsOp, type IdentityChanged } from '@slyng/types';
import { onWsEvent } from '../stores/ws.svelte';

/** What people wrote stays as it is. */
const TEXT = ['content'];

/** The same value with `to` where `from` was, or the very same object if it wasn't there. */
function renamed<T>(value: T, from: string, to: string): T {
	if (value === from) return to as T;
	if (Array.isArray(value)) {
		const next = value.map((item) => renamed(item, from, to));
		return next.some((item, i) => item !== value[i]) ? (next as T) : value;
	}
	if (value instanceof Map) {
		renameIn(value, from, to);
		return value;
	}
	// Timers, streams and the like hold nobody's ID.
	if (!value || Object.getPrototypeOf(value) !== Object.prototype) return value;
	const changed = Object.entries(value).flatMap(([key, item]) => {
		const next = TEXT.includes(key) ? item : renamed(item, from, to);
		return next === item ? [] : [[key, next]];
	});
	return changed.length ? { ...value, ...Object.fromEntries(changed) } : value;
}

function renameIn(kept: unknown[] | Set<unknown> | Map<unknown, unknown>, from: string, to: string) {
	if (kept instanceof Set) {
		if (kept.delete(from)) kept.add(to);
	} else if (kept instanceof Map) {
		for (const [key, value] of [...kept]) {
			const next = renamed(value, from, to);
			if (key === from) kept.delete(from);
			if (key === from || next !== value) kept.set(key === from ? to : key, next);
		}
	} else {
		kept.forEach((item, i) => {
			const next = renamed(item, from, to);
			if (next !== item) kept[i] = next;
		});
	}
}

/** For a store: when someone gets a new ID, go on with that one everywhere in `kept`. */
export function followIds(kept: () => (unknown[] | Set<unknown> | Map<unknown, unknown>)[]): void {
	onWsEvent(WsOp.IDENTITY_CHANGED, (data) => {
		const { from, to } = data as IdentityChanged;
		for (const place of kept()) renameIn(place, from, to);
	});
}
