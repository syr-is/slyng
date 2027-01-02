/** Bots' commands, and what comes back when a command, button, menu or form is used. */

import { SvelteMap } from 'svelte/reactivity';
import {
	INTERACTION_ANSWER_MS,
	INTERACTION_LIFE_MS,
	WsOp,
	type AvailableCommand,
	type CommandChoice,
	type CommandValue,
	type Form,
	type InteractionInput,
	type InteractionUpdate,
	type ValueOption
} from '@slyng/types';
import { getHost } from '../host';
import { idpJson } from '../idp-fetch';
import { getAuth } from './auth.svelte';
import { countUse } from './command-uses';
import { putPrivateMessage, removePrivateMessage, type MessageData } from './messages.svelte';
import { getMembers } from './members.svelte';
import { resolveProfile } from './profiles.svelte';
import { onWsEvent } from './ws.svelte';
import { followIds } from '../utils/rename-id';

export const NO_ANSWER = "The bot didn't respond";
/** On top of the bot's own time, for the news to get here. */
const GRACE_MS = 3_000;

const at = (channelId: string, what: string) =>
	`/channels/${encodeURIComponent(channelId)}/${what}`;

/** Bots have their account on this server, so its address will do outside a server. */
export function botProfile(did: string) {
	const member = getMembers().list.find((m) => m.user_id === did);
	return resolveProfile(did, member?.syr_instance_url ?? (getHost() || window.location.origin));
}

// ── Commands ──

/** Something that can be picked: a command, or one subcommand of it. */
export interface CommandEntry {
	key: string;
	/** As typed after the slash, such as `music play`. */
	name: string;
	description: string;
	bot_did: string;
	command_id: string;
	subcommand?: string;
	/** Required ones first. */
	options: ValueOption[];
}

export function commandEntries(commands: AvailableCommand[]): CommandEntry[] {
	const ordered = (options: ValueOption[]) => [
		...options.filter((o) => o.required),
		...options.filter((o) => !o.required)
	];
	return commands.flatMap((c) => {
		const base = { bot_did: c.bot_did, command_id: c.id };
		const subs = c.options.filter((o) => o.type === 'subcommand');
		if (!subs.length) {
			const options = ordered(c.options.filter((o) => o.type !== 'subcommand'));
			return [
				{
					...base,
					key: c.id,
					name: c.name,
					description: c.description,
					options
				}
			];
		}
		return subs.map((s) => ({
			...base,
			key: `${c.id} ${s.name}`,
			name: `${c.name} ${s.name}`,
			description: s.description,
			subcommand: s.name,
			options: ordered(s.options)
		}));
	});
}

export interface CommandMatch {
	entry: CommandEntry;
	/** What was typed after the name: the start of the first option. */
	rest?: string;
}

const typedIn = (o: ValueOption | undefined) =>
	!!o && !o.choices.length && ['string', 'integer', 'number'].includes(o.type);

export interface RankedMatch extends CommandMatch {
	/** 0 is the very name, 1 the start of it, 2 the start of a word in it. */
	rank: number;
}

/** Every command for what was typed after the slash, best match first. */
export function matchCommands(entries: CommandEntry[], typed: string): RankedMatch[] {
	const query = typed.toLowerCase();
	const name = query.trimEnd();
	if (/^\s|\n/.test(query)) return [];
	const found = entries.flatMap((entry): RankedMatch[] => {
		if (entry.name === name) return [{ entry, rank: 0 }];
		if (entry.name.startsWith(name)) return [{ entry, rank: 1 }];
		if (query.startsWith(`${entry.name} `) && typedIn(entry.options[0])) {
			return [{ entry, rank: 1, rest: typed.slice(entry.name.length).trim() }];
		}
		const inside = entry.name.split(/[ _-]/).some((word) => word.startsWith(name));
		return inside ? [{ entry, rank: 2 }] : [];
	});
	return found.sort((a, b) => a.rank - b.rank || a.entry.name.localeCompare(b.entry.name));
}

/** The same with each bot's together. */
export function findCommands(entries: CommandEntry[], typed: string): CommandMatch[] {
	const found = matchCommands(entries, typed);
	const bots = [...new Set(found.map((f) => f.entry.bot_did))];
	return bots.flatMap((did) =>
		found.filter((f) => f.entry.bot_did === did).map(({ entry, rest }) => ({ entry, rest }))
	);
}

export type OptionValues = Record<string, CommandValue | undefined>;

/** Reads what was entered for an option. Nothing entered gives neither value nor error. */
export function readOption(
	option: ValueOption,
	raw: CommandValue | undefined
): { value?: CommandValue; error?: string } {
	const text = String(raw ?? '').trim();
	if (!text) return option.required ? { error: 'Fill this in' } : {};
	const { min, max } = option;
	if (option.type === 'integer' || option.type === 'number') {
		const value = Number(text);
		if (!Number.isFinite(value)) return { error: 'Enter a number' };
		if (option.type === 'integer' && !Number.isSafeInteger(value)) {
			return { error: 'Enter a whole number' };
		}
		if (min !== undefined && value < min) return { error: `Enter ${min} or more` };
		if (max !== undefined && value > max) return { error: `Enter ${max} or less` };
		return { value };
	}
	if (option.type === 'string' && !option.choices.length) {
		if (min !== undefined && text.length < min) return { error: `Use at least ${min} characters` };
		const most = Math.min(max ?? 6000, 6000);
		if (text.length > most) return { error: `Use up to ${most} characters` };
		return { value: text };
	}
	return { value: raw };
}

export function readOptions(entry: CommandEntry, values: OptionValues) {
	const options: { name: string; value: CommandValue }[] = [];
	const errors: Record<string, string> = {};
	for (const option of entry.options) {
		const { value, error } = readOption(option, values[option.name]);
		if (error) errors[option.name] = error;
		else if (value !== undefined) options.push({ name: option.name, value });
	}
	return { options, errors };
}

const lists = new SvelteMap<string, CommandEntry[]>();
let current: string | null = null;

export const commandsIn = (channelId: string): CommandEntry[] => lists.get(channelId) ?? [];
/** False until we know, so that nobody is told there are none while they load. */
export const commandsKnown = (channelId: string): boolean => lists.has(channelId);

/** Fetches what can be used in a conversation and keeps it right while it's the open one. */
export async function loadCommands(channelId: string): Promise<void> {
	current = channelId;
	try {
		const commands = await idpJson<AvailableCommand[]>(at(channelId, 'commands'));
		lists.set(channelId, commandEntries(commands));
	} catch (err) {
		console.warn('[commands]', err);
	}
}

function reloadCommands() {
	for (const id of lists.keys()) if (id !== current) lists.delete(id);
	if (current) void loadCommands(current);
}
onWsEvent(WsOp.COMMANDS_UPDATE, reloadCommands);
// Back online: a change may have been missed.
onWsEvent(WsOp.READY, reloadCommands);

// Who may use a command, and where its bot is, follows from roles and members.
let soon: ReturnType<typeof setTimeout> | undefined;
function reloadSoon() {
	clearTimeout(soon);
	soon = setTimeout(reloadCommands, 500);
}
onWsEvent(WsOp.ROLE_UPDATE, reloadSoon);
onWsEvent(WsOp.PERMISSION_OVERRIDE_UPDATE, reloadSoon);
const isListedBot = (did: string) =>
	(current ? commandsIn(current) : []).some((c) => c.bot_did === did);
onWsEvent(WsOp.MEMBER_UPDATE, (data) => {
	const { user_id } = data as { user_id: string };
	if (user_id === getAuth().identity?.did || isListedBot(user_id)) reloadSoon();
});
onWsEvent(WsOp.MEMBER_REMOVE, (data) => {
	if (isListedBot((data as { user_id: string }).user_id)) reloadSoon();
});

// ── Using them ──

type Answer = Exclude<InteractionUpdate, { status: 'failed' }>;
/** How it goes on after the bot asked for more time. */
type Follow = (state: 'waiting' | 'done' | 'failed', id: string) => void;

const open = new Map<string, (update: InteractionUpdate) => void>();
let sending = 0;
/** Answers that got here before the server told us the id. */
let early: InteractionUpdate[] = [];

/** Sends it and waits for the bot's first answer. Throws if it's refused or none comes. */
export async function interact(
	channelId: string,
	input: InteractionInput,
	follow?: Follow
): Promise<Answer> {
	let id: string;
	sending++;
	try {
		({ id } = await idpJson<{ id: string }>(at(channelId, 'interactions'), {
			method: 'POST',
			body: JSON.stringify(input)
		}));
	} finally {
		sending--;
	}
	return new Promise((resolve, reject) => {
		let waiting = false;
		let timer: ReturnType<typeof setTimeout>;
		const giveUpIn = (ms: number) => {
			clearTimeout(timer);
			timer = setTimeout(() => take({ id, channel_id: channelId, status: 'failed' }), ms);
		};
		function take(update: InteractionUpdate) {
			if (update.status === 'deferred') {
				if (waiting) return;
				waiting = true;
				giveUpIn(INTERACTION_LIFE_MS + GRACE_MS);
				follow?.('waiting', id);
				return resolve(update);
			}
			clearTimeout(timer);
			open.delete(id);
			if (waiting) return follow?.(update.status === 'failed' ? 'failed' : 'done', id);
			if (update.status === 'failed') return reject(new Error(NO_ANSWER));
			if (update.status === 'form') {
				form = { id, channelId, form: update.form, botDid: update.bot_did };
			}
			resolve(update);
		}
		giveUpIn(INTERACTION_ANSWER_MS + GRACE_MS);
		open.set(id, take);
		const mine = early.filter((u) => u.id === id);
		early = sending ? early.filter((u) => u.id !== id) : [];
		for (const update of mine) open.get(id)?.(update);
	});
}

function settle(update: InteractionUpdate) {
	const take = open.get(update.id);
	if (take) take(update);
	else if (sending) early.push(update);
}

onWsEvent(WsOp.INTERACTION_UPDATE, (data) => {
	const update = data as InteractionUpdate;
	if (update.status === 'private_deleted') {
		return removePrivateMessage(update.channel_id, update.message_id);
	}
	if (update.status === 'private') putPrivateMessage(update.message as MessageData);
	settle(update);
});

// The answer itself says as much as the news of it.
onWsEvent(WsOp.MESSAGE_CREATE, (data) => {
	const { interaction, channel_id } = data as MessageData;
	if (interaction) settle({ id: interaction.id, channel_id, status: 'answered' });
});

export interface OpenForm {
	/** The interaction it was the answer to. */
	id: string;
	channelId: string;
	form: Form;
	botDid: string;
}
/** A command whose bot asked for more time, or never came back after that. */
export interface CommandRun {
	id: string;
	channelId: string;
	entry: CommandEntry;
	values: OptionValues;
	failed: boolean;
}
let form = $state<OpenForm | null>(null);
let runs = $state<CommandRun[]>([]);

export function getInteractions() {
	return {
		get form() {
			return form;
		},
		runsIn: (channelId: string) => runs.filter((r) => r.channelId === channelId)
	};
}

export function closeForm() {
	form = null;
}

export function forgetRun(id: string) {
	runs = runs.filter((r) => r.id !== id);
}

/** Uses a command with values `readOptions` found nothing wrong with. */
export async function runCommand(
	channelId: string,
	entry: CommandEntry,
	values: OptionValues
): Promise<void> {
	await interact(
		channelId,
		{
			type: 'command',
			command_id: entry.command_id,
			subcommand: entry.subcommand,
			options: readOptions(entry, values).options
		},
		(state, id) => {
			if (state === 'waiting') {
				runs = [...runs, { id, channelId, entry, values: { ...values }, failed: false }];
			} else if (state === 'done') forgetRun(id);
			else runs = runs.map((r) => (r.id === id ? { ...r, failed: true } : r));
		}
	);
	const me = getAuth().identity?.did;
	if (me) countUse(me, entry);
}

/** Asks the bot what could go in an option. */
export async function suggestValues(
	channelId: string,
	entry: CommandEntry,
	values: OptionValues,
	focused: string
): Promise<CommandChoice[]> {
	const { options } = readOptions(entry, values);
	const answer = await interact(channelId, {
		type: 'autocomplete',
		command_id: entry.command_id,
		subcommand: entry.subcommand,
		focused,
		options: [
			...options.filter((o) => o.name !== focused),
			// As typed, which needn't be a whole number or long enough yet.
			{ name: focused, value: String(values[focused] ?? '') }
		]
	});
	return answer.status === 'choices' ? answer.choices : [];
}

followIds(() => [runs, lists]);
