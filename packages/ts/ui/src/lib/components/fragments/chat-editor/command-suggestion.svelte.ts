// What the `/` picker shows and which one is highlighted. Driven by the message
// composer, read by <CommandSuggestionPopup>. Works from the store on every
// change, so commands that come or go show at once.
import {
	commandsIn,
	findCommands,
	type CommandMatch
} from '@slyng/app-core/stores/interactions.svelte';

/** Enough to scroll through; typing narrows it down. */
const SHOWN = 100;

export class CommandSuggestion {
	readonly id: string;
	#channelId: () => string | null;
	#pick: (match: CommandMatch) => void;
	/** What follows the slash, or null when the message doesn't start with one. */
	#typed = $state<string | null>(null);
	#dismissed = $state(false);
	#index = $state(0);

	items = $derived.by(() => {
		const channelId = this.#channelId();
		if (!channelId || this.#typed === null || this.#dismissed) return [];
		return findCommands(commandsIn(channelId), this.#typed).slice(0, SHOWN);
	});
	index = $derived(Math.min(this.#index, Math.max(0, this.items.length - 1)));

	constructor(
		id: string,
		channelId: () => string | null,
		pick: (match: CommandMatch) => void
	) {
		this.id = id;
		this.#channelId = channelId;
		this.#pick = pick;
	}

	get typing() {
		return this.#typed !== null;
	}
	get activeId() {
		return this.items.length ? this.optionId(this.index) : undefined;
	}
	optionId(index: number) {
		return `${this.id}-${index}`;
	}

	type(text: string) {
		this.#typed = text.startsWith('/') ? text.slice(1) : null;
		this.#index = 0;
		if (this.#typed === null) this.#dismissed = false;
	}
	dismiss() {
		this.#dismissed = this.typing;
	}
	highlight(index: number) {
		this.#index = index;
	}
	pick(match: CommandMatch) {
		this.#pick(match);
	}

	/** Returns true if the picker used the key. */
	onKeyDown(event: KeyboardEvent): boolean {
		const count = this.items.length;
		if (!count || event.isComposing) return false;
		switch (event.key) {
			case 'ArrowDown':
				this.#index = (this.index + 1) % count;
				return true;
			case 'ArrowUp':
				this.#index = (this.index - 1 + count) % count;
				return true;
			case 'Enter':
				if (event.shiftKey) return false;
				this.pick(this.items[this.index]);
				return true;
			case 'Tab':
				this.pick(this.items[this.index]);
				return true;
			case 'Escape':
				this.dismiss();
				return true;
			default:
				return false;
		}
	}
}
