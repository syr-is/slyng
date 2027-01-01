import { Injectable, NotFoundException } from '@nestjs/common';
import type { Grant } from '@slyng/key-trees';
import type { Result } from '@slyng/key-trees/verify';
import {
	Permissions,
	stringToRecordId,
	type SignatureInfo,
	type SignatureKey,
	type SignatureReply
} from '@slyng/types';
import { AuditLogRepository } from '../audit-log/audit-log.repository';
import { DelegatedKeyRepository } from '../idp/idp.repository';
import { RootKeyService } from '../idp/root-key.service';
import { MessageRepository } from '../message/message.repository';
import { RoleService } from '../role/role.service';
import { MemberAccessService } from '../auth/member-access.service';
import type { KeyGrantRow } from './grants.repository';
import { GrantsService } from './grants.service';

type Explained = NonNullable<Awaited<ReturnType<GrantsService['explain']>>>;
type Ending = Pick<SignatureKey, 'state' | 'until'>;

const iso = (date: Date | string) => new Date(date).toISOString();

/** "Who signed this": the keys behind a message or an audit entry, for people to read. */
@Injectable()
export class SignaturesService {
	constructor(
		private readonly grants: GrantsService,
		private readonly messages: MessageRepository,
		private readonly entries: AuditLogRepository,
		private readonly delegatedKeys: DelegatedKeyRepository,
		private readonly rootKeys: RootKeyService,
		private readonly access: MemberAccessService,
		private readonly roles: RoleService
	) {}

	/** The route has made sure that the viewer may read the channel. */
	async ofMessage(channelId: string, messageId: string, viewer: string): Promise<SignatureReply> {
		const row = messageId.startsWith('message:') ? await this.messages.findById(messageId) : null;
		if (!row || stringToRecordId.encode(row.channel_id) !== channelId) {
			throw new NotFoundException('Message not found');
		}
		const server = await this.access.resolveServerId(channelId);
		if (row.deleted) {
			const { VIEW_REMOVED_MESSAGES } = Permissions;
			const may =
				server &&
				(await this.roles.hasPermission(viewer, server, VIEW_REMOVED_MESSAGES, channelId));
			if (!may) throw new NotFoundException('Message not found');
		}
		// Signed private messages could be passed on, which the others never agreed to.
		return this.of(row.action_id, viewer, { provable: !!server });
	}

	/** The route has made sure that the viewer may read the audit log. */
	async ofEntry(serverId: string, entryId: string, viewer: string): Promise<SignatureReply> {
		const row = entryId.startsWith('audit_log:') ? await this.entries.findById(entryId) : null;
		if (!row || stringToRecordId.encode(row.server_id) !== serverId) {
			throw new NotFoundException('Entry not found');
		}
		return this.of(row.metadata?.action_id, viewer, { provable: true });
	}

	private async of(
		actionId: unknown,
		viewer: string,
		{ provable }: { provable: boolean }
	): Promise<SignatureReply> {
		const found = typeof actionId === 'string' ? await this.grants.explain(actionId) : null;
		if (!found) return { signature: null };
		const { action, result, evidence } = found;
		const signature: SignatureInfo = {
			action_id: action.action_id,
			did: action.did,
			bot_did: action.bot_did ?? null,
			signed_by: action.holder_kind,
			site: action.statement.site,
			result: result.result,
			reason: result.result === 'invalid' ? result.reason : null,
			signed_at: action.statement.issued_at,
			received_at: action.receipt.received_at,
			keys: await this.keysOf(found, viewer),
			salt: provable ? (action.salt ?? null) : null,
			proof: null
		};
		if (provable) {
			const { approvedBy: _, ...shown } = evidence;
			const { genesis, rotations } = await this.rootKeys.history(action.statement.did);
			signature.proof = { ...shown, ...(genesis && { genesis }), rotations };
		}
		return { signature };
	}

	private async keysOf({ action, grant, evidence, result }: Explained, viewer: string) {
		const keys: SignatureKey[] = [];
		const at = new Date(action.receipt.received_at);
		const site = evidence.action.site;
		const common = { bot_did: null, name: null, can_end: false };
		const failed = result.result === 'invalid';
		const state = (ending: Ending): Ending =>
			failed ? { state: 'not_checked', until: null } : ending;

		const { approval, approvedBy, roots } = evidence;
		if (approval) {
			const root = approvedBy?.(action.statement.did, approval) ?? null;
			const replaced = roots?.find((one) => one.key === root)?.replaced_at;
			if (root) {
				keys.push({
					...common,
					holder: 'person',
					key: root,
					grant_id: null,
					host: site,
					created_at: null,
					...state(since(at, replaced))
				});
			}
		}
		const siteKey = grant ? grant.statement.issuer : action.statement.key;
		const delegated = approval && (await this.delegatedKeys.findByPublicKey(siteKey));
		keys.push({
			...common,
			holder: 'site',
			key: siteKey,
			grant_id: grant ? grant.statement.parent : action.grant_id,
			host: site,
			created_at: delegated ? iso(delegated.created_at) : null,
			...state(since(at, delegated?.revoked_at))
		});
		if (grant) {
			const { holder_kind, bot_did } = grant;
			const mine = viewer === grant.did;
			keys.push({
				holder: holder_kind,
				bot_did: bot_did ?? null,
				name: (mine && grant.name) || null,
				key: grant.key,
				grant_id: grant.grant_id,
				host: grant.statement.host,
				created_at: grant.statement.issued_at,
				can_end: mine && isLive(grant),
				...state(endingOf(grant, at, result))
			});
		}
		// It is the key that signed which the problem is about.
		if (failed) keys[keys.length - 1].state = 'invalid';
		return keys;
	}
}

const since = (at: Date, end: Date | string | undefined): Ending => {
	if (!end) return { state: 'good', until: null };
	return { state: new Date(end) > at ? 'ended_since' : 'ended_before', until: iso(end) };
};

function endingOf(grant: KeyGrantRow, at: Date, result: Result): Ending {
	if (result.result === 'revoked') {
		return { state: 'ended_before', until: grant.ended_at ? iso(grant.ended_at) : null };
	}
	if (grant.ended_at) return since(at, grant.ended_at);
	const { expires_at }: Grant = grant.statement;
	return expires_at && new Date(expires_at) <= new Date()
		? { state: 'ran_out_since', until: expires_at }
		: { state: 'good', until: null };
}

const isLive = ({ ended_at, expires_at }: KeyGrantRow) =>
	!ended_at && !(expires_at && new Date(expires_at) <= new Date());
