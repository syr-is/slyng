import { z } from 'zod';
import { LocalUsernameSchema } from './idp.js';
import { SecondFactorField } from './second-factor.js';

export const TEAMS_PER_PERSON = 10;
export const PEOPLE_PER_TEAM = 50;
export const BOTS_PER_TEAM = 25;
export const TESTERS_PER_SANDBOX = 25;
export const TEST_SERVERS_PER_PERSON = 10;
/** Unless the site says otherwise. */
export const SANDBOXES_PER_BOT = 10;

/** From the least to the most. Whoever made a bot without a team is its owner. */
export const BOT_ROLES = ['viewer', 'developer', 'admin', 'owner'] as const;
export const BotRoleSchema = z.enum(BOT_ROLES);
export type BotRole = z.infer<typeof BotRoleSchema>;

/**
 * Who may do what with a bot, and the only place that says so. The server checks it on
 * every route, and the pages leave out what somebody can't do. Null is for nobody.
 */
export const BOT_RULES = {
	production: {
		/** Status, settings, and which tokens and keys there are, without the secrets. */
		read: 'viewer',
		/** Settings, servers and the public list, and releasing a sandbox. */
		write: 'admin',
		/** Make, replace and end tokens, the signing key and sign-in secrets. */
		secrets: 'admin',
		/** Ask for a sandbox to be copied here. */
		propose: 'developer',
		add_sandbox: 'developer',
		/** Into a team or out of it. */
		move: 'owner',
		delete: 'owner'
	},
	sandbox: {
		read: 'viewer',
		write: 'developer',
		secrets: 'developer',
		propose: null,
		add_sandbox: null,
		move: null,
		delete: 'developer'
	}
} as const satisfies Record<BotKind, Record<string, BotRole | null>>;
export type BotKind = 'production' | 'sandbox';
export type BotAction = keyof (typeof BOT_RULES)['production'];
export const BOT_ACTIONS = Object.keys(BOT_RULES.production) as BotAction[];

/** The same for the team itself. */
export const TEAM_RULES = {
	/** Who is in it and what happened. */
	read: 'viewer',
	add_bot: 'admin',
	/** Invite, change and remove viewers and developers. */
	invite: 'admin',
	/** The same for everyone else, and the team's name. */
	manage: 'owner'
} as const satisfies Record<string, BotRole>;
export type TeamAction = keyof typeof TEAM_RULES;

const reaches = (role: BotRole, needed: BotRole | null) =>
	needed !== null && BOT_ROLES.indexOf(role) >= BOT_ROLES.indexOf(needed);
export const mayWithBot = (role: BotRole, kind: BotKind, action: BotAction): boolean =>
	reaches(role, BOT_RULES[kind][action]);
export const mayWithTeam = (role: BotRole, action: TeamAction): boolean =>
	reaches(role, TEAM_RULES[action]);
/** Whether `role` may give or take away `other`. */
export const mayHandle = (role: BotRole, other: BotRole): boolean =>
	mayWithTeam(role, other === 'viewer' || other === 'developer' ? 'invite' : 'manage');

// ── Confirming that it is really them ─────────────────────────────────────

/** Goes along with what could take a live bot away from its makers. */
export const ConfirmationSchema = z.object({
	password: z.string().max(1024).optional(),
	...SecondFactorField
});
export type Confirmation = z.infer<typeof ConfirmationSchema>;
export const ConfirmField = { confirm: ConfirmationSchema.optional() };
export const ConfirmSchema = z.object(ConfirmField);

/** The refusals: give the password, or, without one here, sign in again. */
export const PASSWORD_REQUIRED = 'password_required';
export const SIGN_IN_AGAIN = 'sign_in_again';

// ── Teams ─────────────────────────────────────────────────────────────────

const teamName = z.string().trim().min(1, 'Give it a name').max(60);
export const CreateTeamSchema = z.object({ name: teamName });
export const UpdateTeamSchema = z.object({
	name: teamName.optional(),
	/** On the page where people add the team's bots. */
	show_members: z.boolean().optional()
});
export type UpdateTeam = z.infer<typeof UpdateTeamSchema>;

/** The bots someone is limited to, by DID. Null is all of them. Owners always have all. */
const someBots = z.array(z.string().startsWith('did:').max(200)).min(1).max(BOTS_PER_TEAM);
export const InviteToTeamSchema = z.object({
	username: LocalUsernameSchema,
	role: BotRoleSchema,
	bots: someBots.nullable().default(null),
	...ConfirmField
});
export type InviteToTeam = z.input<typeof InviteToTeamSchema>;
export const UpdateTeamMemberSchema = z.object({
	role: BotRoleSchema.optional(),
	bots: someBots.nullable().optional(),
	...ConfirmField
});
export type UpdateTeamMember = z.infer<typeof UpdateTeamMemberSchema>;

export interface BotTeamView {
	id: string;
	name: string;
	show_members: boolean;
	/** What you are in it. */
	role: BotRole;
	members: number;
	bots: number;
}

/** Somebody by name, as the site knows them. */
export interface BotPerson {
	did: string;
	name: string;
	username: string;
	avatar_url: string | null;
}

export interface BotTeamMember extends BotPerson {
	role: BotRole;
	bots: string[] | null;
	/** They haven't answered yet. */
	invited: boolean;
	since: string;
}

/** A team or a sandbox that wants you, until you answer. */
export interface BotInvitation {
	id: string;
	kind: 'team' | 'tester';
	/** Of the team or the bot. */
	name: string;
	/** In the team. */
	role: BotRole | null;
	/** Of the sandbox. */
	sandbox: string | null;
	from: string;
	created_at: string;
}

/** What someone did with a bot or a team. Never holds a secret. */
export interface BotEvent {
	id: string;
	action: string;
	by: BotPerson;
	/** The bot, with the name of its sandbox, or the person it was about. */
	about: string | null;
	details: string | null;
	at: string;
}

// ── Sandboxes ─────────────────────────────────────────────────────────────

const sandboxName = z.string().trim().min(1, 'Give it a name').max(40);
const endsAt = z.iso.datetime().nullable().optional();
export const CreateSandboxSchema = z.object({
	name: sandboxName,
	/** Start with the settings of Production or another sandbox. Never with secrets. */
	copy_from: z.string().startsWith('did:').max(200).optional(),
	ends_at: endsAt
});
export type CreateSandbox = z.infer<typeof CreateSandboxSchema>;
export const UpdateSandboxSchema = z.object({ name: sandboxName.optional(), ends_at: endsAt });
export type UpdateSandbox = z.infer<typeof UpdateSandboxSchema>;

export interface SandboxView {
	did: string;
	name: string;
	/** From then on it is switched off. */
	ends_at: string | null;
	off: boolean;
}

export const AddTesterSchema = z.object({ username: LocalUsernameSchema });
export interface SandboxTester extends BotPerson {
	accepted: boolean;
}

export interface TestServerView {
	id: string;
	name: string;
	owner: BotPerson;
	/** You can open it. */
	member: boolean;
	created_at: string;
}

/** What `GET /bots/@me/environment` and `client.environment` say. */
export interface BotEnvironment {
	kind: BotKind;
	/** Of the sandbox. */
	name: string | null;
}

/** How a token starts, so that people see what they have in front of them. */
export const TOKEN_PREFIXES: Record<BotKind, string> = {
	production: 'slyng_live_',
	sandbox: 'slyng_sandbox_'
};

/** For how many hours the token before it goes on working. */
export const TOKEN_OVERLAPS = [0, 1, 24, 168] as const;
export const ReplaceBotTokenSchema = z.object({
	overlap_hours: z.union([z.literal(0), z.literal(1), z.literal(24), z.literal(168)]),
	...ConfirmField
});

// ── Status ────────────────────────────────────────────────────────────────

/** How many days of counts are kept. */
export const BOT_DAYS = 14;
export interface BotDay {
	/** Such as `2026-11-30`, in UTC. */
	day: string;
	commands: number;
	/** Commands that the bot didn't answer. */
	errors: number;
}
export interface BotStatus {
	/** Null while nothing is signed in as the bot. */
	connected_since: string | null;
	connections: number;
	servers: number;
	calls: number;
	days: BotDay[];
	/** What happened to its tokens, keys and secrets lately. */
	events: BotEvent[];
}

// ── Copying ───────────────────────────────────────────────────────────────

export const BOT_PARTS = ['profile', 'commands', 'dashboard', 'permissions', 'website'] as const;
export type BotPart = (typeof BOT_PARTS)[number];
export interface BotDifference {
	part: BotPart;
	/** Line by line, as people read it: what is there now, and what would be. */
	now: string[];
	then: string[];
	/** Addresses that stay behind, as they only work on somebody's own computer. */
	left_out: string[];
	/** Why this can't be copied as it is. */
	problem: string | null;
}
export interface BotComparison {
	from: { did: string; name: string };
	to: { did: string; name: string };
	/** Of exactly this. Copying refuses if something changed since it was shown. */
	fingerprint: string;
	differences: BotDifference[];
}
const fingerprint = z.string().min(20).max(100);
const parts = z.array(z.enum(BOT_PARTS)).min(1, 'Choose what to copy');
/** In the query of `GET /bots/:did/copy`. */
export const CompareBotSchema = z.object({ from: z.string().startsWith('did:').max(200) });
export const CopyBotSchema = z.object({
	from: z.string().startsWith('did:').max(200),
	parts,
	fingerprint
});
export type CopyBot = z.infer<typeof CopyBotSchema>;
export const ProposeCopySchema = CopyBotSchema.extend({
	note: z.string().trim().max(500).default('')
});
export type ProposeCopy = z.input<typeof ProposeCopySchema>;
export const ApproveProposalSchema = z.object({ fingerprint });

export interface BotProposal {
	id: string;
	state: 'open' | 'approved' | 'refused' | 'withdrawn';
	/** Null if the sandbox is gone. */
	sandbox: { did: string; name: string } | null;
	parts: BotPart[];
	note: string;
	proposed_by: BotPerson;
	decided_by: BotPerson | null;
	created_at: string;
	decided_at: string | null;
	/** What would be copied isn't what it was when somebody proposed it. */
	changed: boolean;
	/** As things are now, for one that is still open. */
	comparison: BotComparison | null;
}
