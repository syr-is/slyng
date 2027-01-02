/**
 * Every place in the database that holds someone's ID, for the day it changes.
 *
 * A new table or column with an ID belongs here. `where-ids-are.test.ts` fails
 * when a table isn't listed at all, and the end-to-end test of moving an account
 * when an ID stays behind that isn't meant to.
 */

/** Columns that hold one ID, or nothing. */
export const COLUMNS: Record<string, string[]> = {
	audit_log: [
		'actor_id',
		'target_id',
		'target_user_id',
		'metadata.from_user_id',
		'metadata.to_user_id',
		'metadata.sender_id',
		'metadata.target_value',
		'metadata.bot_did',
		'metadata.via_bot'
	],
	// Secrets of its website name their makers too: see `identity-upgrade.repository.ts`.
	bot: ['did', 'owner_id', 'production_did', 'created_by'],
	bot_command: ['bot_did'],
	bot_day: ['bot_did'],
	bot_proposal: ['production_did', 'sandbox_did', 'proposed_by', 'decided_by'],
	bot_team: ['created_by'],
	bot_team_member: ['user_id', 'invited_by'],
	bot_tester: ['bot_did', 'user_id', 'invited_by'],
	bot_token: ['bot_did', 'made_by'],
	channel: ['created_by', 'deleted_by', 'bot_did'],
	channel_participant: ['user_id', 'requested_by'],
	channel_read_state: ['user_id'],
	close_friend: ['user_id', 'friend_id'],
	comment: ['post_did'],
	connection: ['did', 'bot_did'],
	conversation_key: ['did'],
	dashboard_visit: ['user_id', 'bot_did'],
	// What it says is signed, and goes on naming the older ID.
	device_log: ['did'],
	folder: ['owner_id'],
	identity_registry: ['identity_did'],
	idp_audit_log: ['actor_did', 'target_id', 'metadata.post_did', 'metadata.followed_did'],
	// What these say is signed too, and they ended with the move.
	key_grant: ['did', 'bot_did', 'made_by'],
	key_revocation: ['did'],
	local_account: ['did'],
	message: ['sender_id', 'deleted_by', 'pinned_by', 'via_bot', 'interaction.user_id'],
	message_reaction: ['user_id'],
	notification_level: ['did'],
	outbox: ['actor_did', 'did'],
	permission_override: ['target_id'],
	pinned_message: ['pinned_by'],
	platform_session: ['did', 'user_id'],
	post_mention: ['did', 'post_did'],
	poll_vote: ['user_id'],
	push_subscription: ['did'],
	reaction: ['parent_did'],
	report: ['reporter_id', 'target_user_id', 'closed_by'],
	second_factor: ['did'],
	server: ['owner_id', 'sandbox_did'],
	server_application: ['user_id', 'decided_by'],
	server_ban: ['user_id', 'banned_by', 'unbanned_by'],
	server_emoji: ['created_by'],
	server_gif: ['created_by'],
	server_invite: ['created_by', 'target_value'],
	server_member: ['user_id'],
	server_role: ['deleted_by'],
	server_timeout: ['user_id'],
	server_voice_limit: ['user_id'],
	signed_action: ['did', 'bot_did'],
	site_report: ['reporter_id', 'target_did', 'closed_by'],
	thread_follow: ['user_id'],
	upload: ['uploader_id'],
	user: ['did'],
	user_block: ['blocker_id', 'blocked_id'],
	user_follow: ['followed_did'],
	user_ignore: ['user_id', 'ignored_id']
};

/** The ID is part of the record's own ID, which can't change: copied, then deleted. */
export const OWNED = [
	'library_upload',
	'post',
	'emoji',
	'gif',
	'comment',
	'reaction',
	'user_follow'
];

/** What only means something while it lasts. A new one is made under the new ID. */
export const SHORT_LIVED: Record<string, string> = {
	device_request: 'did',
	voice_state: 'user_id'
};

/** Handled one by one, in `identity-upgrade.repository.ts`. */
export const SPECIAL = ['friendship', 'identity', 'kv', 'profile', 'transfer'];

/** Tables that go on saying the older ID, and why. */
export const KEPT: Record<string, string> = {
	identity_alias: 'says where the older ID went',
	identity_rotation: 'the older ID needs its keys to show that it moved',
	delegated_key: 'revoked, and still needed to check posts that were signed with them',
	conversation_epoch: 'signed'
};

/** Tables without anyone's ID. */
export const WITHOUT = ['channel_category', 'used_nonce', 'webhook'];
