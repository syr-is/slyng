import { createHash } from 'node:crypto';
import { canonicalize } from '@slyng/key-trees';
import {
	DASHBOARD_SURFACES,
	missingPermissions,
	PERMISSION_LABELS,
	type BotDashboard,
	type BotDifference,
	type BotPart,
	type BotWebsite,
	type CommandInput,
	type CommandOption
} from '@slyng/types';
import { isLoopback, isOnTheirComputer } from '../sign-in/website-url';

/**
 * Everything that can be copied from one bot to another. Written out one by one, so that
 * tokens, keys and secrets can't come along with something else.
 */
export interface BotSettings {
	profile: { display_name: string; description: string; avatar_url: string | null };
	commands: CommandInput[];
	dashboard: BotDashboard | null;
	permissions: string;
	website: BotWebsite | null;
}

const ONLY_THERE = "its address only works on somebody's own computer";

/** What the live bot could use of it, and what has to stay behind. */
export function forProduction(settings: BotSettings): {
	settings: BotSettings;
	left_out: Partial<Record<BotPart, string[]>>;
	problems: Partial<Record<BotPart, string>>;
} {
	const { dashboard, website } = settings;
	const left_out: Partial<Record<BotPart, string[]>> = {};
	const problems: Partial<Record<BotPart, string>> = {};
	if (dashboard && isOnTheirComputer(dashboard.url)) {
		left_out.dashboard = [dashboard.url];
		problems.dashboard = ONLY_THERE;
	}
	let site = website;
	if (website) {
		// A program that people install waits for them on their own computer.
		const stays = (uri: string) =>
			isOnTheirComputer(uri) && !(website.client_type === 'public' && isLoopback(uri));
		const redirect_uris = website.redirect_uris.filter((uri) => !stays(uri));
		const logout = website.backchannel_logout_uri;
		const local = !!logout && isOnTheirComputer(logout);
		const out = [...website.redirect_uris.filter(stays), ...(local ? [logout] : [])];
		if (out.length) left_out.website = out;
		if (!redirect_uris.length) problems.website = ONLY_THERE;
		site = { ...website, redirect_uris, backchannel_logout_uri: local ? null : logout };
	}
	return { settings: { ...settings, website: site }, left_out, problems };
}

const PLACES = { channel: 'channels', call: 'calls', dm: 'direct messages' };
const yesNo = (on: boolean) => (on ? 'yes' : 'no');
const labels = (bits: string) =>
	missingPermissions(0n, BigInt(bits)).map((name) => PERMISSION_LABELS[name]);

function optionLines(options: CommandOption[], indent: string): string[] {
	return options.flatMap((option) => {
		if (option.type === 'subcommand') {
			return [
				`${indent}${option.name}: ${option.description}`,
				...optionLines(option.options, `${indent}  `)
			];
		}
		// The rest as it is, such as limits and choices.
		const { name, type, description, required, ...rest } = option;
		const more = Object.entries(rest)
			.filter(([, value]) => value !== undefined && value !== false)
			.map(([key, value]) => `${key.replaceAll('_', ' ')} ${JSON.stringify(value)}`);
		return [
			`${indent}${name} (${[type, required && 'required', ...more].filter(Boolean).join(', ')}): ${description}`
		];
	});
}

/** As people read it, line by line. */
const LINES: { [Part in BotPart]: (settings: BotSettings) => string[] } = {
	profile: ({ profile }) => [
		`Name: ${profile.display_name}`,
		`Description: ${profile.description || 'none'}`,
		`Picture: ${profile.avatar_url ?? 'none'}`
	],
	commands: ({ commands }) =>
		commands.flatMap((command) => [
			`/${command.name}: ${command.description}`,
			...optionLines(command.options, '  '),
			...(command.required_permissions
				? [`  For people who may: ${labels(command.required_permissions).join(', ')}`]
				: []),
			...(command.bot_permissions
				? [`  The bot needs: ${labels(command.bot_permissions).join(', ')}`]
				: []),
			...(command.direct_messages ? [] : ['  Not in direct messages'])
		]),
	dashboard: ({ dashboard }) =>
		dashboard
			? [
					`Name: ${dashboard.name}`,
					`Address: ${dashboard.url}`,
					`Shown in: ${DASHBOARD_SURFACES.filter((place) => dashboard.surfaces.includes(place))
						.map((place) => PLACES[place])
						.join(', ')}`
				]
			: [],
	permissions: ({ permissions }) => labels(permissions),
	website: ({ website }) =>
		website
			? [
					...website.redirect_uris.map((uri) => `Goes back to: ${uri}`),
					`Has a server that keeps a secret: ${yesNo(website.client_type === 'confidential')}`,
					`Told about removals at: ${website.backchannel_logout_uri ?? 'nowhere'}`
				]
			: []
};
const PARTS = Object.keys(LINES) as BotPart[];

export function differencesOf(
	now: BotSettings,
	then: BotSettings,
	{ left_out, problems }: Pick<ReturnType<typeof forProduction>, 'left_out' | 'problems'>
): BotDifference[] {
	return PARTS.flatMap((part) => {
		const lines = { now: LINES[part](now), then: LINES[part](then) };
		const same = lines.now.join('\n') === lines.then.join('\n');
		if (same) return [];
		return [
			{
				part,
				...lines,
				left_out: left_out[part] ?? [],
				problem: problems[part] ?? null
			}
		];
	});
}

/** Of exactly these two, so that nobody agrees to something other than what they saw. */
export const fingerprintOf = (...settings: [string, BotSettings][]): string =>
	createHash('sha256')
		.update(canonicalize(JSON.parse(JSON.stringify(settings))))
		.digest('base64url');
