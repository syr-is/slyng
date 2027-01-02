import { Injectable, Logger } from '@nestjs/common';
import { IdpAuditRepository } from './idp-audit.repository';

/**
 * Identity-scoped audit log — the IdP counterpart to the server-scoped
 * `AuditLogService`. Every local-DID content mutation (profile edit, asset
 * upload, story publish/delete, and — in later phases — posts/emojis/gifs)
 * records here. Fire-and-forget like the chat audit log: a failed write logs
 * a warning and never takes down the originating mutation.
 */
export type IdpAuditAction =
	| 'profile_update'
	| 'profile_asset_update'
	| 'story_publish'
	| 'story_delete'
	| 'post_create'
	| 'post_update'
	| 'post_delete'
	| 'post_hide'
	| 'post_show'
	| 'site_report_close'
	| 'emoji_create'
	| 'emoji_delete'
	| 'gif_create'
	| 'gif_delete'
	| 'upload_create'
	| 'upload_update'
	| 'upload_delete'
	| 'upload_share'
	| 'folder_create'
	| 'folder_update'
	| 'folder_delete'
	| 'comment_create'
	| 'comment_update'
	| 'comment_delete'
	| 'reaction_add'
	| 'reaction_remove'
	| 'follow_create'
	| 'follow_update'
	| 'follow_delete'
	| 'registry_add'
	| 'registry_remove'
	| 'registry_sync'
	| 'identity_rotate'
	| 'identity_move'
	| 'identity_move_mode'
	| 'password_change'
	| 'recovery_code_create'
	| 'account_recover'
	| 'account_delete'
	| 'account_export'
	| 'account_export_download'
	| 'account_import'
	| 'bot_create'
	| 'bot_token'
	| 'bot_dashboard'
	| 'bot_website'
	| 'bot_delete'
	| 'bot_unlist'
	| 'bot_list_allow'
	| 'server_unlist'
	| 'server_list_allow'
	| 'dashboard_share'
	| 'dashboard_unshare'
	| 'dashboard_share_friends'
	| 'dashboard_unshare_friends'
	| 'bot_key'
	| 'bot_update'
	| 'bot_move'
	| 'bot_server_leave'
	| 'bot_sandbox_create'
	| 'bot_sandbox_update'
	| 'bot_sandbox_reset'
	| 'bot_sandbox_delete'
	| 'bot_tester_invite'
	| 'bot_tester_join'
	| 'bot_tester_remove'
	| 'bot_test_server_create'
	| 'bot_test_server_reset'
	| 'bot_test_server_delete'
	| 'bot_copy'
	| 'bot_propose'
	| 'bot_proposal_approve'
	| 'bot_proposal_refuse'
	| 'bot_proposal_withdraw'
	| 'bot_team_create'
	| 'bot_team_update'
	| 'bot_team_delete'
	| 'bot_team_invite'
	| 'bot_team_join'
	| 'bot_team_role'
	| 'bot_team_leave'
	| 'bot_team_remove'
	| 'grant_refuse'
	| 'grant_create'
	| 'grant_end'
	| 'connection_create'
	| 'connection_remove'
	| 'second_factor_add'
	| 'second_factor_remove'
	| 'backup_codes_create'
	| 'device_add'
	| 'device_remove'
	| 'encryption_reset';

export type IdpAuditTargetKind =
	| 'profile'
	| 'device'
	| 'story'
	| 'post'
	| 'emoji'
	| 'gif'
	| 'upload'
	| 'folder'
	| 'comment'
	| 'reaction'
	| 'follow'
	| 'registry'
	| 'identity'
	| 'server';

@Injectable()
export class IdpAuditService {
	private readonly logger = new Logger(IdpAuditService.name);

	constructor(private readonly repo: IdpAuditRepository) {}

	async record(params: {
		actorDid: string;
		action: IdpAuditAction;
		targetKind: IdpAuditTargetKind;
		targetId?: string | null;
		metadata?: Record<string, unknown>;
		/** For the activity list of a team of bot makers. */
		teamId?: string;
	}): Promise<void> {
		try {
			await this.repo.create({
				actor_did: params.actorDid,
				action: params.action,
				target_kind: params.targetKind,
				target_id: params.targetId ?? null,
				metadata: params.metadata ?? {},
				...(params.teamId && { team_id: params.teamId }),
				created_at: new Date()
			});
		} catch (err) {
			this.logger.warn(
				`idp audit write failed action=${params.action} actor=${params.actorDid}: ${(err as Error).message}`
			);
		}
	}
}
