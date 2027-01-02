/** What the list shows after a `/`: whose commands, in which order, or why there are none. */

import {
	findCommands,
	matchCommands,
	type CommandEntry,
	type CommandMatch
} from './interactions.svelte';

export interface CommandBot {
	did: string;
	/** How many commands it has here, whatever was typed. */
	count: number;
}

export function botsOf(entries: CommandEntry[]): CommandBot[] {
	const counts = new Map<string, number>();
	for (const { bot_did } of entries) counts.set(bot_did, (counts.get(bot_did) ?? 0) + 1);
	return [...counts].map(([did, count]) => ({ did, count }));
}

/** Commands of all bots: the very name first, then what is used most, then the best match. */
export function findAmongBots(
	entries: CommandEntry[],
	typed: string,
	uses: (entry: CommandEntry) => number
): CommandMatch[] {
	return matchCommands(entries, typed)
		.map((match) => ({ match, exact: match.rank === 0, used: uses(match.entry) }))
		.sort((a, b) => Number(b.exact) - Number(a.exact) || b.used - a.used)
		.map(({ match: { entry, rest } }) => ({ entry, rest }));
}

/** Whether the text can still become a command, rather than being an ordinary message. */
function looksLikeName(entries: CommandEntry[], typed: string): boolean {
	if (!/\s/.test(typed)) return true;
	// Only a command with subcommands goes on after a space.
	const [first, second, ...more] = typed.toLowerCase().split(/\s/);
	if (!first || !second || more.length) return false;
	return entries.some((e) => e.subcommand !== undefined && e.name.startsWith(`${first} `));
}

export interface CommandList {
	matches: CommandMatch[];
	/** Why there are no matches, when that is worth saying. */
	nothing: 'no-commands' | 'no-match' | null;
	/** Bots that do have a match when the chosen one has none. */
	elsewhere: string[];
}

/** `bot` is the chosen one, or null for all of them. */
export function listCommands(
	entries: CommandEntry[],
	typed: string,
	bot: string | null,
	uses: (entry: CommandEntry) => number
): CommandList {
	const several = botsOf(entries).length > 1;
	const matches = bot
		? findCommands(
				entries.filter((e) => e.bot_did === bot),
				typed
			)
		: several
			? findAmongBots(entries, typed, uses)
			: findCommands(entries, typed);
	if (matches.length) return { matches, nothing: null, elsewhere: [] };
	const elsewhere = bot ? botsOf(matchCommands(entries, typed).map((m) => m.entry)) : [];
	const nothing =
		elsewhere.length || looksLikeName(entries, typed)
			? entries.length
				? 'no-match'
				: 'no-commands'
			: null;
	return { matches, nothing, elsewhere: elsewhere.map((b) => b.did) };
}

/** The choice `step` places further, going round through "All", which is null. */
export function nextBot(bots: CommandBot[], chosen: string | null, step: 1 | -1): string | null {
	const choices = [null, ...bots.map((b) => b.did)];
	const at = Math.max(0, choices.indexOf(chosen));
	return choices[(at + step + choices.length) % choices.length];
}
