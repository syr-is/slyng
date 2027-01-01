import type { BotRole } from '@slyng/types';

/** What each role in a team is for, in the order people read them. */
export const ROLES: { id: BotRole; label: string; hint: string }[] = [
	{ id: 'viewer', label: 'Viewer', hint: 'Sees status and settings.' },
	{
		id: 'developer',
		label: 'Developer',
		hint: 'Works on sandboxes, and proposes what goes to Production.'
	},
	{
		id: 'admin',
		label: 'Admin',
		hint: 'Runs Production with its tokens and keys, and invites developers.'
	},
	{ id: 'owner', label: 'Owner', hint: 'Everything, with the team itself and its admins.' }
];
export const roleLabel = (role: BotRole) => ROLES.find(({ id }) => id === role)?.label ?? role;

/** What someone did, after their name. */
const EVENTS: Record<string, string> = {
	bot_create: 'made the bot',
	bot_update: 'changed the settings of',
	bot_delete: 'deleted a bot',
	bot_move: 'moved',
	bot_token: 'changed the tokens of',
	bot_key: 'changed the key of',
	bot_website: 'changed the sign-in of',
	bot_dashboard: 'changed the dashboard of',
	bot_server_add: 'added a server to',
	bot_server_leave: 'took a server from',
	bot_sandbox_create: 'made the sandbox',
	bot_sandbox_update: 'changed the sandbox',
	bot_sandbox_reset: 'reset the sandbox',
	bot_sandbox_delete: 'deleted a sandbox of',
	bot_tester_invite: 'invited a tester to',
	bot_tester_join: 'became a tester of',
	bot_tester_remove: 'removed a tester from',
	bot_test_server_create: 'made a test server for',
	bot_test_server_reset: 'reset a test server of',
	bot_test_server_delete: 'deleted a test server of',
	bot_copy: 'copied settings to',
	bot_propose: 'proposed a copy to',
	bot_proposal_approve: 'approved a proposal for',
	bot_proposal_refuse: 'refused a proposal for',
	bot_proposal_withdraw: 'took back a proposal for',
	bot_team_create: 'made the team',
	bot_team_update: 'changed the team',
	bot_team_invite: 'invited',
	bot_team_join: 'joined the team',
	bot_team_role: 'changed the role of',
	bot_team_leave: 'left the team',
	bot_team_remove: 'removed'
};
export const eventText = (action: string) => EVENTS[action] ?? action.replaceAll('_', ' ');
