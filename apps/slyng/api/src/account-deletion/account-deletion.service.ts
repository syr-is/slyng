import { ConflictException, HttpException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RecordId } from 'surrealdb';
import { stringToRecordId, WsOp, type AccountDeletionCheck, type Attachment } from '@slyng/types';
import { DbService } from '../db/db.service';
import type { AccountDeletionDto } from '../dto';
import { ChatGateway } from '../gateway/chat.gateway';
import { GrantsService } from '../grants/grants.service';
import { GroupService } from '../group/group.service';
import { CredentialsService } from '../idp/credentials.service';
import { IdpAuditService } from '../idp/idp-audit.service';
import { IdentityAliasRepository } from '../idp/identity-alias.repository';
import { LocalAccountRepository } from '../idp/idp.repository';
import { IdpStorageService } from '../idp/idp-storage.service';
import { TransferService } from '../idp/transfer.service';
import { BotTeamService } from '../bot-team/bot-team.service';
import { BotRepository } from '../integration/integration.repository';
import { MemberService } from '../member/member.service';
import { RelationService } from '../relation/relation.service';
import { ServerMemberRepository, ServerRepository } from '../server/server.repository';
import { ServerService } from '../server/server.service';

interface HomeSession {
	id: RecordId;
	syr_instance_url: string;
}

/**
 * Deletes a local account and what it hosts here.
 *
 * An identity can move: the same DID may by now live on another server, and may
 * even be signed in here from there. So nothing is announced to other servers or
 * registries, which would hide the new home too, and someone signed in from
 * their new home keeps their servers, friends and messages.
 */
@Injectable()
export class AccountDeletionService {
	private readonly logger = new Logger(AccountDeletionService.name);

	constructor(
		private readonly db: DbService,
		private readonly config: ConfigService,
		private readonly credentials: CredentialsService,
		private readonly storage: IdpStorageService,
		private readonly transfers: TransferService,
		private readonly accounts: LocalAccountRepository,
		private readonly aliases: IdentityAliasRepository,
		private readonly bots: BotRepository,
		private readonly servers: ServerRepository,
		private readonly memberships: ServerMemberRepository,
		private readonly members: MemberService,
		private readonly relations: RelationService,
		private readonly groups: GroupService,
		private readonly grants: GrantsService,
		private readonly teams: BotTeamService,
		private readonly serverService: ServerService,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway
	) {}

	async check(did: string): Promise<AccountDeletionCheck> {
		if ((await this.sessionsFromNewHome(did)).length) return { owned_servers: [] };
		const owned = await this.servers.findMany({ owner_id: did });
		return {
			owned_servers: owned
				// Those only made to try out a bot go with the account.
				.filter((s) => !s.sandbox_did)
				.map((s) => ({ id: stringToRecordId.encode(s.id), name: s.name })),
			owned_teams: await this.teams.onlyOwnerOf(did)
		};
	}

	async delete(did: string, input: AccountDeletionDto): Promise<void> {
		const { account } = await this.credentials.verify(did, input.password, input.second_factor);
		if (this.configuredAdmins().includes(account.username)) {
			// Whoever took the name next would become an admin.
			throw new ConflictException(
				'This username is listed in SLYNG_ADMIN_USERNAMES. Remove it there first.'
			);
		}
		const { owned_servers, owned_teams } = await this.check(did);
		if (owned_servers.length) {
			throw new ConflictException('Hand over or delete the servers you own first');
		}
		if (owned_teams?.length) {
			throw new ConflictException(
				'You are the only owner of a team for bots. Hand it over or delete it first.'
			);
		}

		const elsewhere = await this.sessionsFromNewHome(did);
		if (!elsewhere.length) {
			for (const bot of await this.bots.findMany({ owner_id: did })) {
				await this.deleteBot(bot.did, input.delete_messages);
			}
			await this.teams.leaveAll(did);
			for (const server of await this.servers.findMany({ owner_id: did })) {
				await this.serverService.delete(stringToRecordId.encode(server.id), did);
			}
		}
		await this.erase(did, account.id, elsewhere, input.delete_messages);

		const kept = elsewhere.map((s) => String(s.id.id));
		this.gateway.endSessions(did, 'Your account was deleted.', ...kept);
		this.gateway.broadcastProfileUpdate(did);
		void this.audit.record({
			actorDid: did,
			action: 'account_delete',
			targetKind: 'identity',
			targetId: did
		});
		this.logger.log(`Account deleted: ${did.slice(0, 24)}…`);
	}

	/** With its sandboxes, and for each the servers that were made to try it out. */
	async deleteBot(did: string, deleteMessages = false): Promise<void> {
		for (const sandbox of await this.bots.findMany({ production_did: did })) {
			await this.deleteBot(sandbox.did, deleteMessages);
		}
		for (const server of await this.servers.findMany({ sandbox_did: did })) {
			await this.serverService.delete(stringToRecordId.encode(server.id), server.owner_id);
		}
		const account = await this.accounts.findByDid(did);
		if (account) await this.erase(did, account.id, [], deleteMessages);
		this.gateway.endSessions(did, 'This bot was deleted.');
		await this.gateway.leaveAllCalls(did);
		this.gateway.broadcastProfileUpdate(did);
	}

	private async erase(
		did: string,
		accountId: RecordId,
		elsewhere: HomeSession[],
		deleteMessages: boolean
	): Promise<void> {
		// First, or an import could still be adding files.
		await this.transfers.removeAll(did);
		await this.grants.endAll(did);
		for (const id of this.idsOf(did)) await this.deleteFiles(id, elsewhere.length > 0);
		if (!elsewhere.length) {
			await this.leaveServersAndFriends(did);
			await this.clearMessages(did, deleteMessages);
		}
		await this.deleteRows(did, accountId, elsewhere);
		this.aliases.forget(did);
	}

	/** This ID and the one before it, which some things are still kept under. */
	private idsOf(did: string): string[] {
		return [did, this.aliases.former(did)].filter((id) => id !== null);
	}

	/** Sessions of the same identity, signed in through a different server. */
	private async sessionsFromNewHome(did: string): Promise<HomeSession[]> {
		const here = new URL(this.config.get('PUBLIC_URL', 'http://localhost:5174')).origin;
		const [sessions] = await this.db.getDb().query<[HomeSession[]]>(
			`SELECT id, syr_instance_url, created_at FROM platform_session
			 WHERE did = $did ORDER BY created_at DESC`,
			{ did }
		);
		return sessions.filter((s) => new URL(s.syr_instance_url).origin !== here);
	}

	/** Pictures that servers use stay: they belong to the server now. */
	private async deleteFiles(did: string, keepChatFiles: boolean): Promise<void> {
		const prefix = `uploads/${did}/`;
		type Pictures = Record<string, string | null>[];
		const [servers, webhooks] = await this.db.getDb().query<[Pictures, Pictures]>(
			`SELECT icon_url, banner_url, invite_background_url FROM server
			 WHERE string::contains(icon_url ?? '', $prefix)
			    OR string::contains(banner_url ?? '', $prefix)
			    OR string::contains(invite_background_url ?? '', $prefix);
			 SELECT avatar_url FROM webhook WHERE string::contains(avatar_url ?? '', $prefix)`,
			{ prefix }
		);
		const used = [...servers, ...webhooks].flatMap((r) => Object.values(r)).filter((url) => !!url);
		const chat = [`${prefix}channels/`, `${prefix}loose/`];
		try {
			await this.storage.deletePrefix(
				prefix,
				(key) =>
					used.some((url) => url?.split('?')[0].endsWith(key)) ||
					(keepChatFiles && chat.some((p) => key.startsWith(p)))
			);
		} catch (err) {
			this.logger.error(`Files not deleted for ${did.slice(0, 24)}…: ${(err as Error).message}`);
			throw new HttpException(
				"Some of your files couldn't be deleted, so your account is still here. Try again.",
				503
			);
		}
	}

	private async leaveServersAndFriends(did: string): Promise<void> {
		for (const { server_id } of await this.memberships.findMany({ user_id: did })) {
			await this.members.leave(stringToRecordId.encode(server_id), did);
		}
		await this.groups.leaveAll(did);
		const [friendships] = await this.db
			.getDb()
			.query<
				[{ user_a_id: string; user_b_id: string }[]]
			>(`SELECT user_a_id, user_b_id FROM friendship WHERE user_a_id = $did OR user_b_id = $did`, { did });
		for (const { user_a_id, user_b_id } of friendships) {
			await this.relations.removeFriend(did, user_a_id === did ? user_b_id : user_a_id);
		}
	}

	/**
	 * What they wrote stays unless they ask otherwise, as it's part of other
	 * people's conversations. Their files are gone either way, so attachments
	 * come off, and a message that was only a file goes with it.
	 */
	private async clearMessages(did: string, all: boolean): Promise<void> {
		type Row = { id: RecordId; channel_id: RecordId; attachments: Attachment[] };
		const [, erased, , stripped] = await this.db.getDb().query<[unknown, Row[], unknown, Row[]]>(
			`BEGIN TRANSACTION;
			 FOR $files IN $folders {
				UPDATE message SET attachments = attachments[WHERE !string::contains(url, $files)],
					kinds = NONE, files_removed = true
				WHERE sender_id = $did
				  AND array::len((attachments ?? [])[WHERE string::contains(url, $files)]) > 0
				RETURN NONE;
			 };
			 UPDATE message SET content = '', encrypted = NONE, attachments = [], embeds = [], mentions = [], poll = NONE, kinds = [],
				files_removed = NONE, deleted = true, deleted_at = deleted_at ?? $now,
				deleted_by = deleted_by ?? $did, updated_at = $now
			 WHERE sender_id = $did
			   AND ($all OR (files_removed = true AND content = '' AND array::len(attachments) = 0))
			 RETURN id, channel_id;
			 DELETE pinned_message WHERE message_id.sender_id = $did AND message_id.deleted = true;
			 UPDATE message SET files_removed = NONE WHERE sender_id = $did AND files_removed = true
			 RETURN id, channel_id, attachments;
			 COMMIT TRANSACTION;`,
			{ did, folders: this.idsOf(did).map((id) => `uploads/${id}/`), all, now: new Date() }
		);
		for (const row of erased) {
			const channel_id = stringToRecordId.encode(row.channel_id);
			this.gateway.emitToChannel(channel_id, {
				op: WsOp.MESSAGE_DELETE,
				d: { id: stringToRecordId.encode(row.id), channel_id }
			});
		}
		for (const row of stripped) {
			this.gateway.emitToChannel(stringToRecordId.encode(row.channel_id), {
				op: WsOp.MESSAGE_UPDATE,
				d: row
			});
		}
		if (all) {
			await this.db
				.getDb()
				.query(
					`DELETE message_reaction WHERE user_id = $did; DELETE poll_vote WHERE user_id = $did;`,
					{
						did
					}
				);
		}
	}

	/**
	 * All at once, so a failure can't leave half an account. The `user` row
	 * stays, holding only the DID and this address: with it, other people's apps
	 * can find out that the author of an old message is gone.
	 */
	private async deleteRows(
		did: string,
		accountId: RecordId,
		elsewhere: HomeSession[]
	): Promise<void> {
		const owned = ['library_upload', 'post', 'emoji', 'gif', 'comment', 'reaction', 'user_follow'];
		const byDid = [
			'identity',
			'delegated_key',
			'key_grant',
			'key_revocation',
			'signed_action',
			'connection',
			'identity_rotation',
			'second_factor',
			'bot',
			'local_account'
		];
		const chat = `
			DELETE upload WHERE uploader_id = $did;
			DELETE channel_read_state WHERE user_id = $did;
			DELETE thread_follow WHERE user_id = $did;
			DELETE notification_level WHERE did = $did;
			DELETE push_subscription WHERE did = $did;
			FOR $id IN $dids { DELETE device_log WHERE did = $id };
			DELETE device_request WHERE did = $did;
			DELETE conversation_key WHERE did = $did;
			DELETE dashboard_visit WHERE user_id = $did OR bot_did = $did;
			DELETE voice_state WHERE user_id = $did;
			DELETE bot_team_member WHERE user_id = $did;
			DELETE bot_tester WHERE user_id = $did;
			DELETE user_block WHERE blocker_id = $did;
			DELETE user_ignore WHERE user_id = $did;
			DELETE close_friend WHERE user_id = $did;
			DELETE close_friend WHERE friend_id = $did;
			DELETE server_application WHERE user_id = $did;
			DELETE post_mention WHERE did = $did;
			DELETE permission_override WHERE target_type = 'user' AND target_id = $did;
			UPDATE user CONTENT {
				did: did, syr_instance_url: syr_instance_url,
				created_at: created_at, updated_at: time::now()
			} WHERE did = $did;`;
		await this.db.getDb().query(
			`BEGIN TRANSACTION;
			 LET $was_bot = (SELECT VALUE id FROM ONLY bot WHERE did = $did LIMIT 1);
			 ${owned.map((t) => `DELETE ${t} WHERE id.created_by = $did;`).join('\n')}
			 -- One by one: with an index over several columns, IN finds nothing.
			 FOR $id IN $dids { ${byDid.map((t) => `DELETE ${t} WHERE did = $id;`).join('\n')} };
			 DELETE post_mention WHERE post_did = $did;
			 DELETE site_report WHERE target_did = $did AND kind = 'post';
			 DELETE bot_token WHERE bot_did = $did;
			 DELETE bot_command WHERE bot_did = $did;
			 DELETE bot_day WHERE bot_did = $did;
			 DELETE bot_tester WHERE bot_did = $did;
			 DELETE bot_proposal WHERE production_did = $did OR (sandbox_did = $did AND state = 'open');
			 UPDATE bot_team_member SET bots -= $was_bot WHERE type::is::array(bots) AND $was_bot IN bots;
			 DELETE connection WHERE bot_did = $did;
			 DELETE identity_alias WHERE to = $did;
			 DELETE profile WHERE account_id = $account;
			 DELETE folder WHERE owner_id = $did;
			 DELETE identity_registry WHERE identity_did = $did;
			 DELETE outbox WHERE actor_did = $did;
			 DELETE platform_session WHERE did = $did AND id NOT IN $kept;
			 ${elsewhere.length ? 'UPDATE user SET syr_instance_url = $home WHERE did = $did;' : chat}
			 COMMIT TRANSACTION;`,
			{
				did,
				dids: this.idsOf(did),
				account: accountId,
				kept: elsewhere.map((s) => s.id),
				...(elsewhere.length ? { home: elsewhere[0].syr_instance_url } : {})
			}
		);
	}

	private configuredAdmins(): string[] {
		return (this.config.get<string>('SLYNG_ADMIN_USERNAMES') ?? '').split(',').map((s) => s.trim());
	}
}
