/** What a grant can allow, in the words that people see. */
export interface AbilityText {
	/** Finishes "It can": what the bot does. */
	title: string;
	/** Only for the ones that start switched off. */
	warning?: string;
	/** Used in a server, so a grant can limit it to some of them. */
	inServers?: true;
}

/**
 * All that a bot can ask for on this site. What isn't here can't be asked for.
 * https://docs.slyng.gg/specs/bot-grants#abilities
 */
export const ABILITIES = {
	'profile.read': { title: 'See your profile and status' },
	'servers.read': { title: 'See which servers you are in, where the bot is too' },
	'messages.send': {
		title: 'Send messages as you in servers, and edit and delete the ones it sent',
		inServers: true
	},
	'reactions.*': { title: 'Add and remove your reactions, and vote in polls', inServers: true },
	'threads.manage': { title: 'Open and archive threads as you', inServers: true },
	'messages.read': {
		title: 'Read channels that you can read, where the bot can read too',
		warning: 'It also sees what other people write there.',
		inServers: true
	},
	'dms.read': {
		title: "Read your direct messages that aren't encrypted",
		warning: 'The people you write with never agreed to this. They see that a bot reads along.'
	},
	'dms.send': {
		title: 'Write direct messages as you',
		warning: 'People will get messages in your name that you may not have seen.'
	},
	'friends.manage': {
		title: 'Send and answer friend requests',
		warning: 'It can add and remove friends without asking you each time.'
	},
	'messages.moderate': {
		title: "Remove and pin other people's messages",
		warning: 'It can do this wherever you can.',
		inServers: true
	},
	'members.moderate': {
		title: 'Time out, kick and ban members',
		warning: 'It can do this wherever you can, and it counts as done by you.',
		inServers: true
	},
	'servers.manage': {
		title: 'Change channels, roles and settings',
		warning: 'It can change how your servers work, and lock people out of channels.',
		inServers: true
	},
	'profile.write': {
		title: 'Change your profile',
		warning: 'Everyone sees the change as yours.'
	},
	'posts.write': {
		title: 'Publish posts and stories',
		warning: 'They appear under your name, also on other sites.'
	}
} as const satisfies Record<string, AbilityText>;

export type AbilityId = keyof typeof ABILITIES;
export const ABILITY_IDS = Object.keys(ABILITIES) as [AbilityId, ...AbilityId[]];

export const isAbility = (id: string): id is AbilityId => Object.hasOwn(ABILITIES, id);
export const abilityText = (id: AbilityId): AbilityText => ABILITIES[id];
/** Starts switched off, with a warning. */
export const isSensitive = (id: AbilityId) => 'warning' in ABILITIES[id];

/** Too powerful to be given by accident, so no pattern covers them. */
const NAMED_ONLY = ['tree.publish', 'credentials.issue'];

/** `*` covers all, `messages.*` covers `messages.send`. */
export const covers = (wide: string, narrow: string) =>
	wide === narrow ||
	(!NAMED_ONLY.includes(narrow) &&
		(wide === '*' || (wide.endsWith('.*') && narrow.startsWith(wide.slice(0, -1)))));

export const allCovered = (wide: string[], narrow: string[]) =>
	narrow.every((n) => wide.some((w) => covers(w, n)));

/** Whether `servers` in a grant has a say in this. What isn't known counts as yes. */
export const isInServers = (action: string) => {
	const id = ABILITY_IDS.find((ability) => covers(ability, action));
	return !id || 'inServers' in ABILITIES[id];
};
