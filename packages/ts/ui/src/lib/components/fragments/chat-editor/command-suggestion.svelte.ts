// What the `/` picker shows, whose commands, and which one is highlighted.
// Driven by the message composer, read by <CommandSuggestionPopup>. Works from
// the store on every change, so commands that come or go show at once.
import {
	botProfile,
	commandsIn,
	commandsKnown,
	type CommandMatch
} from '@slyng/app-core/stores/interactions.svelte';
import { botsOf, listCommands, nextBot } from '@slyng/app-core/stores/command-list';
import { usesBy } from '@slyng/app-core/stores/command-uses';
import { getAuth } from '@slyng/app-core/stores/auth.svelte';
import { displayName } from '@slyng/app-core/stores/profiles.svelte';

/** How many rows are drawn at first, and added each time the end comes near. */
const STEP = 100;

export class CommandSuggestion {
	readonly id: string;
	#channelId: () => string | null;
	#pick: (match: CommandMatch) => void;
	/** What follows the slash, or null when the message doesn't start with one. */
	#typed = $state<string | null>(null);
	#dismissed = $state(false);
	#index = $state(0);
	#chosen = $state<string | null>(null);
	#drawn = $state(STEP);

	#entries = $derived.by(() => {
		const channelId = this.#channelId();
		return channelId && commandsKnown(channelId) ? commandsIn(channelId) : null;
	});
	#list = $derived.by(() => {
		if (!this.#entries || this.#typed === null || this.#dismissed) return null;
		return listCommands(this.#entries, this.#typed, this.bot, usesBy(getAuth().identity?.did));
	});

	/** Everyone with commands here, by name. */
	bots = $derived(
		botsOf(this.#entries ?? [])
			.map((bot) => {
				const profile = botProfile(bot.did);
				return { ...bot, avatar: profile.avatar_url, name: displayName(profile, bot.did) };
			})
			.sort((a, b) => a.name.localeCompare(b.name) || a.did.localeCompare(b.did))
	);
	/** The chosen bot, or null for all. One that left isn't chosen any more. */
	bot = $derived(
		this.bots.length > 1 && this.bots.some((b) => b.did === this.#chosen) ? this.#chosen : null
	);
	items = $derived(this.#list?.matches ?? []);
	nothing = $derived(this.#list?.nothing ?? null);
	elsewhere = $derived(this.#list?.elsewhere ?? []);
	index = $derived(Math.min(this.#index, Math.max(0, this.items.length - 1)));
	/** The highlighted one is always among them. */
	drawn = $derived(this.items.slice(0, Math.max(this.#drawn, this.index + 1)));

	constructor(id: string, channelId: () => string | null, pick: (match: CommandMatch) => void) {
		this.id = id;
		this.#channelId = channelId;
		this.#pick = pick;
	}

	get typing() {
		return this.#typed !== null;
	}
	get open() {
		return this.items.length > 0 || this.nothing !== null;
	}
	get activeId() {
		return this.items.length ? this.optionId(this.index) : undefined;
	}
	optionId(index: number) {
		return `${this.id}-${index}`;
	}

	type(text: string) {
		this.#typed = text.startsWith('/') ? text.slice(1) : null;
		this.#toTop();
		if (this.#typed === null) {
			this.#dismissed = false;
			this.#chosen = null;
		}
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
	/** Shows one bot's commands, or everyone's with null. */
	choose(bot: string | null) {
		this.#chosen = bot;
		this.#toTop();
	}
	drawMore() {
		if (this.drawn.length < this.items.length) this.#drawn = this.drawn.length + STEP;
	}
	#toTop() {
		this.#index = 0;
		this.#drawn = STEP;
	}

	/** Returns true if the picker used the key. */
	onKeyDown(event: KeyboardEvent): boolean {
		if (!this.open || event.isComposing) return false;
		const arrow = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
		if (arrow && event.altKey && this.bots.length > 1) {
			this.choose(nextBot(this.bots, this.bot, arrow));
			return true;
		}
		if (event.key === 'Escape') {
			this.dismiss();
			return true;
		}
		// With nothing to choose, Enter sends the message like any other.
		const count = this.items.length;
		if (!count) return false;
		if (arrow) {
			this.#index = (this.index + arrow + count) % count;
			return true;
		}
		if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
			this.pick(this.items[this.index]);
			return true;
		}
		return false;
	}
}
