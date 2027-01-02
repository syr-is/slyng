import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Surreal } from 'surrealdb';

@Injectable()
export class DbService implements OnModuleDestroy {
	private readonly logger = new Logger(DbService.name);
	private db: Surreal;
	private connected = false;

	constructor(private readonly config: ConfigService) {
		this.db = new Surreal();
	}

	async connect(): Promise<void> {
		if (this.connected) return;

		const url = this.config.get('SURREALDB_URL', 'ws://localhost:8100/rpc');
		const user = this.config.get('SURREALDB_USER', 'root');
		const pass = this.config.get('SURREALDB_PASS', 'slyng-dev-password');
		const namespace = this.config.get('SURREALDB_NAMESPACE', 'slyng');
		const database = this.config.get('SURREALDB_DATABASE', 'slyng');

		await this.db.connect(url);
		await this.db.signin({ username: user, password: pass });
		await this.db.use({ namespace, database });

		this.connected = true;
		this.logger.log(`Connected to SurrealDB at ${url}`);
	}

	async initializeSchema(): Promise<void> {
		await this.db.query(`
			DEFINE TABLE IF NOT EXISTS server SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_server_owner ON TABLE server COLUMNS owner_id;
			DEFINE INDEX IF NOT EXISTS idx_server_sandbox ON TABLE server COLUMNS sandbox_did;
			DEFINE INDEX IF NOT EXISTS idx_server_listed ON TABLE server COLUMNS listed;

			-- Asking to join a server, and what became of it.
			DEFINE TABLE IF NOT EXISTS server_application SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_application_server ON TABLE server_application COLUMNS server_id, status;
			DEFINE INDEX IF NOT EXISTS idx_application_user ON TABLE server_application COLUMNS user_id;

			DEFINE TABLE IF NOT EXISTS server_member SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_member_server ON TABLE server_member COLUMNS server_id;
			DEFINE INDEX IF NOT EXISTS idx_member_user ON TABLE server_member COLUMNS user_id;
			DEFINE INDEX IF NOT EXISTS idx_member_unique ON TABLE server_member COLUMNS server_id, user_id UNIQUE;

			DEFINE TABLE IF NOT EXISTS server_role SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_role_server ON TABLE server_role COLUMNS server_id;

			DEFINE TABLE IF NOT EXISTS server_invite SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_invite_code ON TABLE server_invite COLUMNS code UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_invite_server ON TABLE server_invite COLUMNS server_id;

			DEFINE TABLE IF NOT EXISTS channel_category SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_category_server ON TABLE channel_category COLUMNS server_id;

			DEFINE TABLE IF NOT EXISTS channel SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_channel_server ON TABLE channel COLUMNS server_id;
			DEFINE INDEX IF NOT EXISTS idx_channel_parent ON TABLE channel COLUMNS parent_id;
			DEFINE INDEX IF NOT EXISTS idx_channel_root ON TABLE channel COLUMNS root_message_id;
			DEFINE INDEX IF NOT EXISTS idx_channel_dm_pair ON TABLE channel COLUMNS dm_pair UNIQUE;

			DEFINE TABLE IF NOT EXISTS thread_follow SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_thread_follow ON TABLE thread_follow COLUMNS thread_id, user_id UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_thread_follow_user ON TABLE thread_follow COLUMNS user_id;

			DEFINE TABLE IF NOT EXISTS bot SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_bot_did ON TABLE bot COLUMNS did UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_bot_owner ON TABLE bot COLUMNS owner_id;
			-- It was on the bot itself while a bot had one token.
			REMOVE INDEX IF EXISTS idx_bot_token ON TABLE bot;
			DEFINE INDEX IF NOT EXISTS idx_bot_team ON TABLE bot COLUMNS team_id;
			DEFINE INDEX IF NOT EXISTS idx_bot_production ON TABLE bot COLUMNS production_did;
			DEFINE TABLE IF NOT EXISTS bot_team SCHEMALESS;
			DEFINE TABLE IF NOT EXISTS bot_team_member SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_bot_team_member ON TABLE bot_team_member COLUMNS team_id, user_id UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_bot_team_member_user ON TABLE bot_team_member COLUMNS user_id;
			DEFINE TABLE IF NOT EXISTS bot_tester SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_bot_tester ON TABLE bot_tester COLUMNS bot_did, user_id UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_bot_tester_user ON TABLE bot_tester COLUMNS user_id;
			DEFINE TABLE IF NOT EXISTS bot_proposal SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_bot_proposal ON TABLE bot_proposal COLUMNS production_did;
			DEFINE TABLE IF NOT EXISTS bot_day SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_bot_day ON TABLE bot_day COLUMNS bot_did, day UNIQUE;
			DEFINE TABLE IF NOT EXISTS bot_token SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_bot_token_hash ON TABLE bot_token COLUMNS token_hash UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_bot_token_bot ON TABLE bot_token COLUMNS bot_did;
			DEFINE TABLE IF NOT EXISTS bot_command SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_bot_command_bot ON TABLE bot_command COLUMNS bot_did;
			DEFINE INDEX IF NOT EXISTS idx_bot_command_server ON TABLE bot_command COLUMNS server_id;

			DEFINE TABLE IF NOT EXISTS dashboard_visit SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_dashboard_visit ON TABLE dashboard_visit COLUMNS user_id, bot_did UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_dashboard_visit_bot ON TABLE dashboard_visit COLUMNS bot_did;

			-- Keys that may act for someone here, how they were ended, and what they did.
			DEFINE TABLE IF NOT EXISTS key_grant SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_key_grant ON TABLE key_grant COLUMNS grant_id UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_key_grant_key ON TABLE key_grant COLUMNS key UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_key_grant_did ON TABLE key_grant COLUMNS did;
			DEFINE INDEX IF NOT EXISTS idx_key_grant_bot ON TABLE key_grant COLUMNS bot_did;
			DEFINE INDEX IF NOT EXISTS idx_key_grant_session ON TABLE key_grant COLUMNS session_hash;
			DEFINE TABLE IF NOT EXISTS key_revocation SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_key_revocation ON TABLE key_revocation COLUMNS grant_id;
			DEFINE INDEX IF NOT EXISTS idx_key_revocation_did ON TABLE key_revocation COLUMNS did;
			DEFINE TABLE IF NOT EXISTS used_nonce SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_used_nonce ON TABLE used_nonce COLUMNS expires_at;
			DEFINE TABLE IF NOT EXISTS signed_action SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_signed_action ON TABLE signed_action COLUMNS action_id UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_signed_action_did ON TABLE signed_action COLUMNS did;
			DEFINE INDEX IF NOT EXISTS idx_signed_action_bot ON TABLE signed_action COLUMNS bot_did;
			DEFINE INDEX IF NOT EXISTS idx_signed_action_subject ON TABLE signed_action COLUMNS subject;
			DEFINE TABLE IF NOT EXISTS connection SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_connection ON TABLE connection COLUMNS did, bot_did, kind UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_connection_bot ON TABLE connection COLUMNS bot_did;

			DEFINE TABLE IF NOT EXISTS webhook SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_webhook_server ON TABLE webhook COLUMNS server_id;
			DEFINE INDEX IF NOT EXISTS idx_webhook_channel ON TABLE webhook COLUMNS channel_id;

			DEFINE TABLE IF NOT EXISTS channel_participant SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_participant_channel ON TABLE channel_participant COLUMNS channel_id;
			DEFINE INDEX IF NOT EXISTS idx_participant_user ON TABLE channel_participant COLUMNS user_id;
			DEFINE INDEX IF NOT EXISTS idx_participant_requested ON TABLE channel_participant COLUMNS requested_by;

			DEFINE TABLE IF NOT EXISTS message SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_message_channel ON TABLE message COLUMNS channel_id;
			-- For search and history. Never CONCURRENTLY: until such an index is built, queries
			-- use it and miss messages. Built at once, 200,000 messages take 2 seconds.
			DEFINE INDEX IF NOT EXISTS idx_message_channel_time ON TABLE message COLUMNS channel_id, created_at;
			DEFINE INDEX IF NOT EXISTS idx_message_sender ON TABLE message COLUMNS sender_id;

			-- Encrypted direct messages: public keys and sealed keys only.
			DEFINE TABLE IF NOT EXISTS device_log SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_device_log ON TABLE device_log COLUMNS did, generation, seq UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_device_log_device ON TABLE device_log COLUMNS device;
			DEFINE TABLE IF NOT EXISTS device_request SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_device_request ON TABLE device_request COLUMNS did;
			DEFINE TABLE IF NOT EXISTS conversation_epoch SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_conversation_epoch ON TABLE conversation_epoch COLUMNS channel_id, epoch UNIQUE;
			DEFINE TABLE IF NOT EXISTS conversation_key SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_conversation_key ON TABLE conversation_key COLUMNS channel_id, epoch, device UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_conversation_key_did ON TABLE conversation_key COLUMNS did;

			DEFINE TABLE IF NOT EXISTS message_reaction SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_reaction_message ON TABLE message_reaction COLUMNS message_id;

			DEFINE TABLE IF NOT EXISTS poll_vote SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_poll_vote_message ON TABLE poll_vote COLUMNS message_id;

			DEFINE TABLE IF NOT EXISTS pinned_message SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_pinned_channel ON TABLE pinned_message COLUMNS channel_id;

			DEFINE TABLE IF NOT EXISTS channel_read_state SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_read_user ON TABLE channel_read_state COLUMNS user_id;
			DEFINE INDEX IF NOT EXISTS idx_read_channel ON TABLE channel_read_state COLUMNS channel_id;

			DEFINE TABLE IF NOT EXISTS voice_state SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_voice_channel ON TABLE voice_state COLUMNS channel_id;
			DEFINE INDEX IF NOT EXISTS idx_voice_user ON TABLE voice_state COLUMNS user_id;

			DEFINE TABLE IF NOT EXISTS user SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_user_did ON TABLE user COLUMNS did UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_alias_did ON TABLE identity_alias COLUMNS did UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_alias_to ON TABLE identity_alias COLUMNS to UNIQUE;

			DEFINE TABLE IF NOT EXISTS platform_session SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_session_user ON TABLE platform_session COLUMNS user_id;
			DEFINE INDEX IF NOT EXISTS idx_session_did ON TABLE platform_session COLUMNS did;

			DEFINE TABLE IF NOT EXISTS notification_level SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_notification_level ON TABLE notification_level COLUMNS did, target UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_notification_target ON TABLE notification_level COLUMNS target;

			DEFINE TABLE IF NOT EXISTS push_subscription SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_push_endpoint ON TABLE push_subscription COLUMNS endpoint UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_push_did ON TABLE push_subscription COLUMNS did;

			DEFINE TABLE IF NOT EXISTS upload SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_upload_uploader ON TABLE upload COLUMNS uploader_id;
			DEFINE INDEX IF NOT EXISTS idx_upload_channel ON TABLE upload COLUMNS channel_id;

			DEFINE TABLE IF NOT EXISTS server_ban SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_ban_server_user ON TABLE server_ban COLUMNS server_id, user_id;
			DEFINE INDEX IF NOT EXISTS idx_ban_active ON TABLE server_ban COLUMNS active;

			DEFINE TABLE IF NOT EXISTS server_timeout SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_timeout_member ON TABLE server_timeout COLUMNS server_id, user_id UNIQUE;
			DEFINE TABLE IF NOT EXISTS server_voice_limit SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_voice_limit_member ON TABLE server_voice_limit COLUMNS server_id, user_id UNIQUE;

			DEFINE TABLE IF NOT EXISTS report SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_report_server ON TABLE report COLUMNS server_id, status;

			DEFINE TABLE IF NOT EXISTS audit_log SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_audit_server_created ON TABLE audit_log COLUMNS server_id, created_at;
			DEFINE INDEX IF NOT EXISTS idx_audit_target_user ON TABLE audit_log COLUMNS server_id, target_user_id;
			DEFINE INDEX IF NOT EXISTS idx_audit_action ON TABLE audit_log COLUMNS server_id, action;
			DEFINE INDEX IF NOT EXISTS idx_audit_channel ON TABLE audit_log COLUMNS server_id, channel_id;

			DEFINE TABLE IF NOT EXISTS friendship SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_friendship_pair ON TABLE friendship COLUMNS user_a_id, user_b_id UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_friendship_user_a ON TABLE friendship COLUMNS user_a_id;
			DEFINE INDEX IF NOT EXISTS idx_friendship_user_b ON TABLE friendship COLUMNS user_b_id;
			DEFINE INDEX IF NOT EXISTS idx_friendship_status ON TABLE friendship COLUMNS status;

			DEFINE TABLE IF NOT EXISTS user_block SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_block_pair ON TABLE user_block COLUMNS blocker_id, blocked_id UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_block_blocker ON TABLE user_block COLUMNS blocker_id;
			DEFINE INDEX IF NOT EXISTS idx_block_blocked ON TABLE user_block COLUMNS blocked_id;

			-- One-sided: friend_id never learns of it.
			DEFINE TABLE IF NOT EXISTS close_friend SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_close_friend_pair ON TABLE close_friend COLUMNS user_id, friend_id UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_close_friend_friend ON TABLE close_friend COLUMNS friend_id;

			DEFINE TABLE IF NOT EXISTS user_ignore SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_ignore_pair ON TABLE user_ignore COLUMNS user_id, ignored_id UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_ignore_user ON TABLE user_ignore COLUMNS user_id;

			DEFINE TABLE IF NOT EXISTS permission_override SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_perm_override_server ON TABLE permission_override COLUMNS server_id;
			DEFINE INDEX IF NOT EXISTS idx_perm_override_scope ON TABLE permission_override COLUMNS scope_type, scope_id;
			DEFINE INDEX IF NOT EXISTS idx_perm_override_target ON TABLE permission_override COLUMNS target_type, target_id;
			DEFINE INDEX IF NOT EXISTS idx_perm_override_unique ON TABLE permission_override COLUMNS server_id, scope_type, scope_id, target_type, target_id UNIQUE;

			-- Local identity provider (slyng-as-syr-instance). Table shapes
			-- mirror syr's (apps/syr/app/src/lib/services/db.ts) so content
			-- stays portable between slyng and dedicated syr instances.
			DEFINE TABLE IF NOT EXISTS local_account SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_local_account_username ON TABLE local_account COLUMNS username UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_local_account_did ON TABLE local_account COLUMNS did UNIQUE;

			DEFINE TABLE IF NOT EXISTS second_factor SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_second_factor_did ON TABLE second_factor COLUMNS did;
			DEFINE INDEX IF NOT EXISTS idx_second_factor_credential ON TABLE second_factor COLUMNS credential_id UNIQUE;

			DEFINE TABLE IF NOT EXISTS identity SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_identity_did ON TABLE identity COLUMNS did UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_identity_account ON TABLE identity COLUMNS account_id UNIQUE;

			DEFINE TABLE IF NOT EXISTS delegated_key SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_delegated_key_public ON TABLE delegated_key COLUMNS public_key UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_delegated_key_did ON TABLE delegated_key COLUMNS did;
			DEFINE INDEX IF NOT EXISTS idx_delegated_key_origin ON TABLE delegated_key COLUMNS did, scope, platform_origin;

			DEFINE TABLE IF NOT EXISTS profile SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_profile_account ON TABLE profile COLUMNS account_id UNIQUE;

				-- Root-key rotation chain (P12). One row per rotation statement.
				-- The (did, seq) UNIQUE index is the atomicity/rollback backstop:
				-- a divergent or replayed same-seq append fails at the DB tier,
				-- rolling back the enclosing transaction. The current root is
				-- always derived from the verified chain, never a stored column.
				DEFINE TABLE IF NOT EXISTS identity_rotation SCHEMALESS;
				DEFINE INDEX IF NOT EXISTS idx_identity_rotation_did ON TABLE identity_rotation COLUMNS did;
				DEFINE INDEX IF NOT EXISTS idx_identity_rotation_seq ON TABLE identity_rotation COLUMNS did, seq UNIQUE;

			DEFINE TABLE IF NOT EXISTS kv SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_kv_type ON TABLE kv COLUMNS kv_type;
			DEFINE INDEX IF NOT EXISTS idx_kv_expires ON TABLE kv COLUMNS expires_at;

			-- Owned/portable content (composite ids: table:{created_by, id}).
			-- Named library_upload to avoid colliding with the chat upload
			-- table. The id.created_by subfield indexes are defined separately
			-- below (best-effort — some SurrealDB builds reject them).
			DEFINE TABLE IF NOT EXISTS library_upload SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_library_upload_folder ON TABLE library_upload COLUMNS folder_id;
			DEFINE INDEX IF NOT EXISTS idx_library_upload_status ON TABLE library_upload COLUMNS status;
			DEFINE INDEX IF NOT EXISTS idx_library_upload_public ON TABLE library_upload COLUMNS is_public;

			DEFINE TABLE IF NOT EXISTS folder SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_folder_owner ON TABLE folder COLUMNS owner_id;
			DEFINE INDEX IF NOT EXISTS idx_folder_owner_name ON TABLE folder COLUMNS owner_id, name, parent_id;

			-- Owned blog/media posts (composite ids: post:{created_by, id}).
			-- The id.created_by subfield index is defined separately below.
			DEFINE TABLE IF NOT EXISTS post SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_post_visibility ON TABLE post COLUMNS visibility;
			DEFINE INDEX IF NOT EXISTS idx_post_status ON TABLE post COLUMNS status;
			DEFINE INDEX IF NOT EXISTS idx_post_created ON TABLE post COLUMNS created_at;
			DEFINE INDEX IF NOT EXISTS idx_post_tags ON TABLE post COLUMNS tags;

			-- Who was mentioned in which post.
			DEFINE TABLE IF NOT EXISTS post_mention SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_post_mention_did ON TABLE post_mention COLUMNS did, created_at;
			DEFINE INDEX IF NOT EXISTS idx_post_mention_post ON TABLE post_mention COLUMNS post_did, post_id;

			-- Reports of posts and listed servers, for the admins of the site.
			DEFINE TABLE IF NOT EXISTS site_report SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_site_report_status ON TABLE site_report COLUMNS status, created_at;

			-- Custom emoji + personal GIFs (composite ids: {emoji,gif}:{created_by, id}).
			DEFINE TABLE IF NOT EXISTS emoji SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_emoji_status ON TABLE emoji COLUMNS status;
			DEFINE TABLE IF NOT EXISTS gif SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_gif_status ON TABLE gif COLUMNS status;

			-- Server-owned emoji/sticker + GIF sets (server-native, NOT federated).
			-- Keyed by server_id (plain auto-id rows, no composite). Every member
			-- reads them; MANAGE_EMOJIS gates mutations. Capped at 250 each in the
			-- service. Used platform-wide (a member can type them in any channel/DM).
			DEFINE TABLE IF NOT EXISTS server_emoji SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_server_emoji_server ON TABLE server_emoji COLUMNS server_id;
			DEFINE INDEX IF NOT EXISTS idx_server_emoji_status ON TABLE server_emoji COLUMNS status;
			DEFINE TABLE IF NOT EXISTS server_gif SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_server_gif_server ON TABLE server_gif COLUMNS server_id;
			DEFINE INDEX IF NOT EXISTS idx_server_gif_status ON TABLE server_gif COLUMNS status;

			-- Interactions (P8): comments + reactions (composite ids), follows
			-- (composite id keyed by follower did). Post/target lookups index
			-- the flat columns; per-author + by-follower listings ride the
			-- id.created_by subfield index defined separately below.
			DEFINE TABLE IF NOT EXISTS comment SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_comment_post ON TABLE comment COLUMNS post_did, post_id;
			DEFINE TABLE IF NOT EXISTS reaction SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_reaction_target ON TABLE reaction COLUMNS parent_type, parent_did, parent_id;
			DEFINE TABLE IF NOT EXISTS user_follow SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_user_follow_followed ON TABLE user_follow COLUMNS followed_did;

			-- Registry / discovery outbox (P9). identity_registry: publication
			-- registries the user announces to. outbox: root-signed hosting-record
			-- push jobs (durable, retryable). Both are instance-local job/config
			-- state (hard-deleted), not composite-id owned content.
			DEFINE TABLE IF NOT EXISTS identity_registry SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_identity_registry_did ON TABLE identity_registry COLUMNS identity_did;
			DEFINE INDEX IF NOT EXISTS idx_identity_registry_unique ON TABLE identity_registry COLUMNS identity_did, registry_url UNIQUE;
			-- Exports and imports: the queue slyng-worker takes its jobs from.
			-- active is the DID until a job ends, then the row's own id, which
			-- keeps each person to one at a time.
			DEFINE TABLE IF NOT EXISTS transfer SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_transfer_active ON TABLE transfer COLUMNS active UNIQUE;
			DEFINE INDEX IF NOT EXISTS idx_transfer_did ON TABLE transfer COLUMNS did;

			DEFINE TABLE IF NOT EXISTS outbox SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_outbox_actor ON TABLE outbox COLUMNS actor_did;
			DEFINE INDEX IF NOT EXISTS idx_outbox_status_retry ON TABLE outbox COLUMNS status, next_retry_at;

			-- Instance-level identity audit (distinct from server-scoped audit_log).
			DEFINE TABLE IF NOT EXISTS idp_audit_log SCHEMALESS;
			DEFINE INDEX IF NOT EXISTS idx_idp_audit_actor ON TABLE idp_audit_log COLUMNS actor_did, created_at;
			DEFINE INDEX IF NOT EXISTS idx_idp_audit_action ON TABLE idp_audit_log COLUMNS action;
			DEFINE INDEX IF NOT EXISTS idx_idp_audit_team ON TABLE idp_audit_log COLUMNS team_id;
			DEFINE INDEX IF NOT EXISTS idx_idp_audit_target ON TABLE idp_audit_log COLUMNS target_id;
		`);

		// Composite-id (id.created_by) indexes speed the DID-scoped story /
		// profile listings. Indexing a record-id subfield isn't supported on
		// every SurrealDB build, so isolate it: an unsupported syntax logs a
		// warning instead of aborting schema init (the queries still work via
		// a scan until the index lands). Mirrors syr's db.ts.
		try {
			await this.db.query(`
				DEFINE INDEX IF NOT EXISTS idx_library_upload_created_by ON TABLE library_upload COLUMNS id.created_by;
					DEFINE INDEX IF NOT EXISTS idx_post_created_by ON TABLE post COLUMNS id.created_by;
					DEFINE INDEX IF NOT EXISTS idx_emoji_created_by ON TABLE emoji COLUMNS id.created_by;
					DEFINE INDEX IF NOT EXISTS idx_gif_created_by ON TABLE gif COLUMNS id.created_by;
					DEFINE INDEX IF NOT EXISTS idx_comment_created_by ON TABLE comment COLUMNS id.created_by;
					DEFINE INDEX IF NOT EXISTS idx_reaction_created_by ON TABLE reaction COLUMNS id.created_by;
					DEFINE INDEX IF NOT EXISTS idx_user_follow_created_by ON TABLE user_follow COLUMNS id.created_by;
			`);
		} catch (err) {
			this.logger.warn(
				`Could not define id.created_by indexes on composite-id tables (record-id subfield). ` +
					`DID-scoped listings stay scan-based until added: ${(err as Error).message}`
			);
		}

		// Backfill pre-existing rows that were created before new fields were added.
		await this.db.query(`UPDATE server_ban SET active = true WHERE active = NONE;`);
		// One token per bot became several.
		await this.db.query(`
			BEGIN TRANSACTION;
			FOR $bot IN (SELECT * FROM bot WHERE token_hash != NONE) {
				CREATE bot_token SET bot_did = $bot.did, name = 'First token',
					token_hash = $bot.token_hash, created_at = $bot.created_at;
				UPDATE $bot.id SET token_hash = NONE;
			};
			COMMIT TRANSACTION;
		`);
		// Blocking someone didn't end following each other before 1.4.3.
		await this.db.query(`
			FOR $b IN (SELECT blocker_id, blocked_id FROM user_block) {
				DELETE user_follow WHERE id.created_by = $b.blocker_id AND followed_did = $b.blocked_id;
				DELETE user_follow WHERE id.created_by = $b.blocked_id AND followed_did = $b.blocker_id;
			};
		`);
		await this.db.query(`UPDATE message SET deleted = false WHERE deleted = NONE;`);
		await this.db.query(`UPDATE channel SET deleted = false WHERE deleted = NONE;`);
		await this.db.query(`UPDATE server_role SET deleted = false WHERE deleted = NONE;`);
		// Block 11: tristate role permissions. Copy legacy `permissions` bitmask
		// into `permissions_allow`; default `permissions_deny` to '0'. Idempotent
		// because the WHERE clauses only match rows missing the new fields.
		await this.db.query(
			`UPDATE server_role SET permissions_allow = permissions WHERE permissions_allow = NONE;`
		);
		await this.db.query(
			`UPDATE server_role SET permissions_deny = '0' WHERE permissions_deny = NONE;`
		);
		// Relations: default DM + friend-request policies to 'open' for existing users.
		await this.db.query(`UPDATE user SET allow_dms = 'open' WHERE allow_dms = NONE;`);
		// Bots used to be closed to direct messages, and can't choose for themselves.
		await this.db.query(
			`UPDATE user SET allow_dms = 'open'
			 WHERE allow_dms = 'closed' AND did IN (SELECT VALUE did FROM bot);`
		);
		await this.db.query(
			`UPDATE user SET allow_friend_requests = 'open' WHERE allow_friend_requests = NONE;`
		);

		this.logger.log('Schema initialized');
	}

	getDb(): Surreal {
		if (!this.connected) {
			throw new Error('Slyng DB not connected');
		}
		return this.db;
	}

	async disconnect(): Promise<void> {
		if (this.connected) {
			await this.db.close();
			this.connected = false;
			this.logger.log('Disconnected from SurrealDB');
		}
	}

	async onModuleDestroy() {
		await this.disconnect();
	}
}
