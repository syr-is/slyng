import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import {
	DeviceEntrySchema,
	EPOCH_LABEL,
	EpochSchema,
	WsOp,
	deviceId,
	parseSigned,
	readDeviceLog,
	stringToRecordId,
	trustedNow,
	verifyText,
	type ConversationEncryption,
	type DeviceApprove,
	type DeviceLog,
	type DeviceRequestCreate,
	type DeviceStart,
	type DevicesView,
	type Encrypted,
	type EpochCreate,
	type Signed
} from '@slyng/types';
import {
	ChannelParticipantRepository,
	ChannelRepository,
	type ChannelRow
} from '../channel/channel.repository';
import { ChatGateway } from '../gateway/chat.gateway';
import { IdpAuditService, type IdpAuditAction } from '../idp/idp-audit.service';
import { DmPolicyService, dmRefusal } from '../relation/dm-policy.service';
import { DmRequestService } from '../relation/dm-request.service';
import {
	ConversationEpochRepository,
	ConversationKeyRepository,
	DeviceLogRepository,
	DeviceRequestRepository,
	type DeviceLogRow
} from './encryption.repository';

/** How many devices of one account may wait for approval at a time. */
const MAX_REQUESTS = 10;

const DEVICES_CHANGED = 'Your devices changed in the meantime. Try again.';
const KEYS_CHANGED = 'The keys of this conversation changed in the meantime. Try again.';

/**
 * Keeps what encrypted direct messages need: device logs, and conversation keys
 * it cannot open. The apps verify all of it themselves. What is checked here
 * keeps a broken or outdated app from locking people out.
 */
@Injectable()
export class EncryptionService {
	private queue: Promise<unknown> = Promise.resolve();

	constructor(
		private readonly logs: DeviceLogRepository,
		private readonly requests: DeviceRequestRepository,
		private readonly epochs: ConversationEpochRepository,
		private readonly keys: ConversationKeyRepository,
		private readonly channels: ChannelRepository,
		private readonly participants: ChannelParticipantRepository,
		private readonly policy: DmPolicyService,
		private readonly dmRequests: DmRequestService,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway
	) {}

	/** One change at a time: each builds on what the last one left. */
	private exclusive<T>(run: () => Promise<T>): Promise<T> {
		const result = this.queue.then(run);
		this.queue = result.catch(() => {});
		return result;
	}

	// ── Devices ──

	async devices(did: string, device?: string): Promise<DevicesView> {
		const [rows, requests, used] = await Promise.all([
			this.logs.findLogs(did),
			this.requests.findMany({ did }, { sort: { field: 'created_at' } }),
			this.keys.inEncrypted(did)
		]);
		const mine = rows.filter((r) => device && r.device === device && r.handover).at(-1);
		return {
			logs: this.byGeneration(rows),
			names: Object.fromEntries(
				rows.flatMap((r) =>
					r.device
						? [[r.device, { name: r.name ?? '', added_at: new Date(r.created_at).toISOString() }]]
						: []
				)
			),
			requests: requests.map(({ id, seal_key, sign_key, name, created_at }) => ({
				id: stringToRecordId.encode(id),
				seal_key,
				sign_key,
				name,
				created_at: new Date(created_at).toISOString()
			})),
			in_use: used,
			handover:
				mine?.handover && mine.handover_by
					? { by: mine.handover_by, sealed: mine.handover }
					: null
		};
	}

	/** The account's first device, or its first one after a reset. */
	start(did: string, { entry, name, reset }: DeviceStart): Promise<void> {
		return this.exclusive(async () => {
			const rows = await this.logs.findLogs(did);
			if (rows.length && !reset) throw new ConflictException(DEVICES_CHANGED);
			const log = await readDeviceLog(did, [entry]);
			if (!log) throw new BadRequestException('This is not a valid first device');
			const device = [...trustedNow(log)][0];
			const generation = (rows.at(-1)?.generation ?? 0) + 1;
			await this.logs.append(
				{ did, generation, seq: 0, ...entry, device, name },
				{ dropKeysOf: 'all' }
			);
			await this.forgetRequest(did, device);
			await this.devicesChanged(did, rows.length ? 'encryption_reset' : 'device_add', device);
		});
	}

	ask(did: string, input: DeviceRequestCreate): Promise<void> {
		return this.exclusive(async () => {
			const waiting = await this.requests.findMany({ did });
			if (waiting.some((r) => r.seal_key === input.seal_key && r.sign_key === input.sign_key)) {
				return;
			}
			if (waiting.length >= MAX_REQUESTS) {
				throw new BadRequestException('Too many devices are waiting. Refuse some of them first.');
			}
			await this.requests.create({ did, ...input, created_at: new Date() });
			this.tell([did], { did });
		});
	}

	async refuse(did: string, requestId: string): Promise<void> {
		const request = requestId.startsWith('device_request:')
			? await this.requests.findById(requestId)
			: null;
		if (request?.did !== did) throw new NotFoundException('This device is no longer waiting');
		await this.requests.delete(request.id);
		this.tell([did], { did });
	}

	approve(did: string, { entry, keys, held, handover }: DeviceApprove): Promise<void> {
		return this.exclusive(async () => {
			const { change, position } = await this.extend(did, entry);
			if (!change.add) throw new BadRequestException('This does not add a device');
			const device = await deviceId(change.add);
			const { seal_key } = change.add;
			const request = await this.requests.findOne({ did, seal_key });
			if (!request) throw new NotFoundException('This device is no longer waiting');

			const place = (channel: string, epoch: number) => `${channel} ${epoch}`;
			const holding = await this.keys.findMany({ did, device: change.by });
			if (holding.length !== held) throw new ConflictException(KEYS_CHANGED);
			const readable = new Set(
				holding.map((k) => place(stringToRecordId.encode(k.channel_id), k.epoch))
			);
			const given = new Set(keys.map((k) => place(k.channel_id, k.epoch)));
			if (given.size !== keys.length || ![...given].every((p) => readable.has(p))) {
				throw new BadRequestException('A device can only pass on keys it has');
			}
			await this.logs.append(
				{
					did,
					...position,
					...entry,
					device,
					name: request.name,
					handover,
					handover_by: change.by
				},
				{
					keys: keys.map((k) => ({
						channel_id: stringToRecordId.decode(k.channel_id),
						epoch: k.epoch,
						did,
						device,
						by: change.by,
						sealed: k.sealed
					}))
				}
			);
			await this.forgetRequest(did, device);
			await this.devicesChanged(did, 'device_add', device);
		});
	}

	remove(did: string, entry: Signed): Promise<void> {
		return this.exclusive(async () => {
			const { change, position } = await this.extend(did, entry);
			if (!change.remove) throw new BadRequestException('This does not remove a device');
			await this.logs.append({ did, ...position, ...entry }, { dropKeysOf: change.remove });
			await this.devicesChanged(did, 'device_remove', change.remove);
		});
	}

	private async extend(did: string, entry: Signed) {
		const rows = await this.logs.findLogs(did);
		const log = await this.current(did, rows);
		const next = log && (await readDeviceLog(did, [...log.entries, entry]));
		const change = parseSigned(DeviceEntrySchema, entry);
		if (!log || !change || next?.entries.length !== log.entries.length + 1) {
			throw new ConflictException(DEVICES_CHANGED);
		}
		const position = { generation: rows.at(-1)?.generation ?? 1, seq: log.entries.length };
		return { change, position };
	}

	private byGeneration(rows: DeviceLogRow[]): Signed[][] {
		const logs = new Map<number, Signed[]>();
		for (const { generation, body, signature } of rows) {
			logs.set(generation, [...(logs.get(generation) ?? []), { body, signature }]);
		}
		return [...logs.values()];
	}

	private async current(did: string, rows?: DeviceLogRow[]): Promise<DeviceLog | null> {
		const entries = this.byGeneration(rows ?? (await this.logs.findLogs(did))).at(-1);
		return entries ? readDeviceLog(did, entries) : null;
	}

	private async forgetRequest(did: string, device: string): Promise<void> {
		for (const request of await this.requests.findMany({ did })) {
			if ((await deviceId(request)) === device) await this.requests.delete(request.id);
		}
	}

	private async devicesChanged(did: string, action: IdpAuditAction, device: string): Promise<void> {
		this.tell(new Set([did, ...(await this.keys.findPeople(did))]), { did });
		void this.audit.record({ actorDid: did, action, targetKind: 'device', targetId: device });
	}

	// ── Conversations ──

	async conversation(
		channelId: string,
		did: string,
		device?: string
	): Promise<ConversationEncryption> {
		const channel = await this.direct(channelId);
		const people = await this.peopleIn(channel);
		const [logs, epochs, keys] = await Promise.all([
			Promise.all(
				people.map(async (person) => ({
					did: person,
					logs: this.byGeneration(await this.logs.findLogs(person))
				}))
			),
			this.epochs.findMany({ channel_id: channel.id }, { sort: { field: 'epoch' } }),
			device ? this.keys.findMany({ channel_id: channel.id, did, device }) : []
		]);
		return {
			encrypted: channel.encrypted === true,
			people: logs,
			epochs: epochs.map(({ body, signature }) => ({ body, signature })),
			keys: keys.map(({ epoch, by, sealed }) => ({ epoch, by, sealed }))
		};
	}

	/** Start using a new key. The first one turns encryption on, for good. */
	startEpoch(channelId: string, did: string, input: EpochCreate): Promise<void> {
		return this.exclusive(async () => {
			const channel = await this.direct(channelId);
			const people = await this.peopleIn(channel);
			const other = people.find((p) => p !== did);
			if (people.length !== 2 || !other) {
				throw new BadRequestException('Encryption needs two people');
			}
			const check = await this.policy.canDM(did, other);
			if (!check.allowed) throw new ForbiddenException(dmRefusal(check.reason));
			if ((await this.dmRequests.isBot(did)) || (await this.dmRequests.isBot(other))) {
				throw new BadRequestException("Conversations with bots can't be encrypted");
			}
			if (await this.participants.isPending(channel.id)) {
				throw new ForbiddenException('They have to accept your message first');
			}

			const statement = parseSigned(EpochSchema, input);
			if (statement?.channel !== channelId) throw new BadRequestException('This is not a valid key');
			const latest = await this.epochs.findLatest(channel.id);
			const [mine, theirs] = await this.logsOf(did, other);
			if (
				statement.epoch !== (latest?.epoch ?? 0) + 1 ||
				!this.upToDate(statement.heads, mine, theirs)
			) {
				throw new ConflictException(KEYS_CHANGED);
			}

			const maker = trustedNow(mine).has(statement.by) && mine.devices.get(statement.by);
			if (
				!maker ||
				!(await verifyText(maker.sign_key, EPOCH_LABEL, input.body, input.signature))
			) {
				throw new BadRequestException('This is not a valid key');
			}
			const owner = new Map(
				[mine, theirs].flatMap((log) => [...trustedNow(log)].map((id) => [id, log.did] as const))
			);
			const sealedFor = new Set(input.keys.map((k) => k.device));
			if (
				input.keys.length !== owner.size ||
				sealedFor.size !== owner.size ||
				![...sealedFor].every((id) => owner.has(id))
			) {
				throw new BadRequestException('Every device needs the key, and no other');
			}

			const { epoch, by } = statement;
			await this.epochs.start(
				{ channel_id: channel.id, epoch, body: input.body, signature: input.signature },
				input.keys.map(({ device, sealed }) => ({
					channel_id: channel.id,
					epoch,
					did: owner.get(device) as string,
					device,
					by,
					sealed
				}))
			);
			this.tell(people, { channel_id: channelId });
		});
	}

	/** Refuses plain text once encryption is on, and keys that are out of date. */
	async checkMessage(channel: ChannelRow | null, did: string, encrypted?: Encrypted) {
		if (!channel?.encrypted) {
			if (encrypted) throw new BadRequestException('This conversation is not encrypted');
			return;
		}
		if (!encrypted) {
			throw new BadRequestException('This conversation only takes encrypted messages');
		}
		const other = (await this.peopleIn(channel)).find((p) => p !== did);
		const latest = await this.epochs.findLatest(channel.id);
		const heads = latest && parseSigned(EpochSchema, latest)?.heads;
		const [mine, theirs] = await this.logsOf(did, other ?? '');
		if (
			latest?.epoch !== encrypted.epoch ||
			!heads ||
			!this.upToDate(heads, mine, theirs) ||
			!trustedNow(mine).has(encrypted.device)
		) {
			throw new ConflictException(KEYS_CHANGED);
		}
	}

	private upToDate(heads: string[], mine: DeviceLog, theirs: DeviceLog): boolean {
		return heads.includes(mine.head) && heads.includes(theirs.head);
	}

	private async logsOf(did: string, other: string): Promise<[DeviceLog, DeviceLog]> {
		const [mine, theirs] = await Promise.all([this.current(did), this.current(other)]);
		if (!mine) throw new ConflictException(DEVICES_CHANGED);
		if (!theirs) throw new BadRequestException('They have no device for encrypted messages yet');
		return [mine, theirs];
	}

	private async direct(channelId: string): Promise<ChannelRow> {
		const channel = await this.channels.findById(channelId);
		if (channel?.type !== 'direct') {
			throw new BadRequestException('Only direct messages between two people can be encrypted');
		}
		return channel;
	}

	private async peopleIn(channel: { id: RecordId }): Promise<string[]> {
		return (await this.participants.findMany({ channel_id: channel.id })).map((p) => p.user_id);
	}

	/** Says what changed and no more: the apps fetch it again. */
	private tell(dids: Iterable<string>, d: { did: string } | { channel_id: string }): void {
		for (const did of dids) this.gateway.emitToUser(did, { op: WsOp.ENCRYPTION_UPDATE, d });
	}
}
