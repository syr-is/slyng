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
	continues,
	deviceId,
	isCurrent,
	isSealedNow,
	parseSigned,
	readDeviceLog,
	stringToRecordId,
	trustedNow,
	verifyText,
	type ConversationEncryption,
	type DeviceApprove,
	type DeviceKeys,
	type DeviceLog,
	type DeviceRequestCreate,
	type DeviceStart,
	type DevicesView,
	type Encrypted,
	type EpochCreate,
	type HeldKey,
	type PassedKeys,
	type Signed
} from '@slyng/types';
import {
	ChannelParticipantRepository,
	ChannelRepository,
	type ChannelRow
} from '../channel/channel.repository';
import { ChatGateway } from '../gateway/chat.gateway';
import { IdentityAliasRepository } from '../idp/identity-alias.repository';
import { IdpAuditService, type IdpAuditAction } from '../idp/idp-audit.service';
import { DmPolicyService, dmRefusal } from '../relation/dm-policy.service';
import { DmRequestService } from '../relation/dm-request.service';
import {
	ConversationEpochRepository,
	ConversationKeyRepository,
	DeviceLogRepository,
	DeviceRequestRepository,
	type ConversationKeyRow,
	type DeviceLogRow
} from './encryption.repository';

/** How many devices of one account may wait for approval at a time. */
const MAX_REQUESTS = 10;

const DEVICES_CHANGED = 'Your devices changed in the meantime. Try again.';
/** What an app from before version 2 of the device log is told, whatever it tries. */
const UPDATE = 'Update Slyng to use encrypted messages. In a browser, reload the page.';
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
		private readonly aliases: IdentityAliasRepository,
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
		const [former, rows, requests, used] = await Promise.all([
			this.aliases.former(did),
			this.logs.findLogs(did),
			this.requests.findMany({ did }, { sort: { field: 'created_at' } }),
			this.keys.inEncrypted(did)
		]);
		const mine = rows.filter((r) => device && r.device === device && r.handover).at(-1);
		return {
			former,
			logs: this.byGeneration(rows),
			names: Object.fromEntries(
				rows.flatMap((r) =>
					r.device
						? [[r.device, { name: r.name ?? '', added_at: new Date(r.created_at).toISOString() }]]
						: []
				)
			),
			requests: requests.filter(isCurrent).map(({ id, ...request }) => ({
				id: stringToRecordId.encode(id),
				seal_key: request.seal_key,
				sign_key: request.sign_key,
				kem_key: request.kem_key,
				name: request.name,
				created_at: new Date(request.created_at).toISOString()
			})),
			in_use: used,
			handover:
				mine?.handover && mine.handover_by
					? { by: mine.handover_by, sealed: mine.handover }
					: null
		};
	}

	/** With all it takes to open them and seal them for another device. */
	async heldKeys(did: string, device: string): Promise<HeldKey[]> {
		const rows = await this.keys.findMany({ did, device });
		const channels = new Map(rows.map((r) => [stringToRecordId.encode(r.channel_id), r.channel_id]));
		const [added, epochs] = await Promise.all([
			this.logs.findAdded([...new Set(rows.map((r) => r.by))]),
			// Not with IN: on the first column of this index it finds nothing.
			Promise.all([...channels.values()].map((channel_id) => this.epochs.findMany({ channel_id })))
		]);
		const place = (r: { channel_id: RecordId; epoch: number }) =>
			`${stringToRecordId.encode(r.channel_id)} ${r.epoch}`;
		const statements = new Map(epochs.flat().map((e) => [place(e), e]));
		const makers = new Map<string, DeviceKeys>();
		for (const row of added) {
			const keys = parseSigned(DeviceEntrySchema, row)?.add;
			if (row.device && keys) makers.set(row.device, keys);
		}
		return rows.map((row) => {
			const epoch = statements.get(place(row));
			// Leaving it out would make the device drop the key for good.
			if (!epoch) throw new Error(`Key without an epoch: ${place(row)}`);
			return {
				channel_id: stringToRecordId.encode(row.channel_id),
				epoch: { body: epoch.body, signature: epoch.signature },
				by: makers.get(row.by) ?? null,
				sealed: row.sealed
			};
		});
	}

	/**
	 * The account's first device, its first one after a reset, or one that takes
	 * over from an older log and brings along what it could read.
	 */
	start(did: string, { entry, name, reset, passed }: DeviceStart): Promise<void> {
		return this.exclusive(async () => {
			const rows = await this.logs.findLogs(did);
			const change = parseSigned(DeviceEntrySchema, entry);
			if (change?.add && !isCurrent(change.add)) throw new BadRequestException(UPDATE);
			const log = await readDeviceLog([did], [entry]);
			if (!log) throw new BadRequestException('This is not a valid first device');
			const device = [...trustedNow(log)][0];

			let keys: Omit<ConversationKeyRow, 'id'>[] = [];
			if (change?.follows) {
				const known = await this.current(did, rows);
				if (!known || !(await continues(log, known))) {
					throw new ConflictException(DEVICES_CHANGED);
				}
				keys = await this.passOn(did, change.follows.by, device, passed);
			} else if (rows.length && !reset) {
				throw new ConflictException(DEVICES_CHANGED);
			}
			const generation = (rows.at(-1)?.generation ?? 0) + 1;
			await this.logs.append(
				{ did, generation, seq: 0, ...entry, device, name },
				{ dropKeysOf: 'all', keys }
			);
			await this.forgetRequest(did, device);
			const startsOver = rows.length && !change?.follows;
			await this.devicesChanged(did, startsOver ? 'encryption_reset' : 'device_add', device);
		});
	}

	/** Keys that one device sealed for another, if that's all it had and nothing else. */
	private async passOn(
		did: string,
		by: string,
		device: string,
		passed?: PassedKeys
	): Promise<Omit<ConversationKeyRow, 'id'>[]> {
		if (!passed?.keys.every((k) => isSealedNow(k.sealed))) throw new BadRequestException(UPDATE);
		const { keys, held } = passed;
		const place = (channel: string, epoch: number) => `${channel} ${epoch}`;
		const holding = await this.keys.findMany({ did, device: by });
		if (holding.length !== held) throw new ConflictException(KEYS_CHANGED);
		const readable = new Set(
			holding.map((k) => place(stringToRecordId.encode(k.channel_id), k.epoch))
		);
		const given = new Set(keys.map((k) => place(k.channel_id, k.epoch)));
		if (given.size !== keys.length || ![...given].every((p) => readable.has(p))) {
			throw new BadRequestException('A device can only pass on keys it has');
		}
		return keys.map((k) => ({
			channel_id: stringToRecordId.decode(k.channel_id),
			epoch: k.epoch,
			did,
			device,
			by,
			sealed: k.sealed
		}));
	}

	ask(did: string, input: DeviceRequestCreate): Promise<void> {
		return this.exclusive(async () => {
			if (!isCurrent(input)) throw new BadRequestException(UPDATE);
			const waiting = await this.requests.findMany({ did });
			const device = await deviceId(input);
			if ((await Promise.all(waiting.map(deviceId))).includes(device)) return;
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

	approve(did: string, { entry, handover, ...passed }: DeviceApprove): Promise<void> {
		return this.exclusive(async () => {
			const { change, position } = await this.extend(did, entry);
			if (!change.add) throw new BadRequestException('This does not add a device');
			const device = await deviceId(change.add);
			const waiting = await this.requests.findMany({ did });
			const at = (await Promise.all(waiting.map(deviceId))).indexOf(device);
			if (at < 0) throw new NotFoundException('This device is no longer waiting');
			const { name } = waiting[at];
			await this.logs.append(
				{ did, ...position, ...entry, device, name, handover, handover_by: change.by },
				{ keys: await this.passOn(did, change.by, device, passed) }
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
		const change = parseSigned(DeviceEntrySchema, entry);
		if (change) this.refuseOld(rows, change.by);
		const log = await this.current(did, rows);
		const next = log && (await readDeviceLog([log.did], [...log.entries, entry]));
		if (!log || !change || next?.entries.length !== log.entries.length + 1) {
			throw new ConflictException(DEVICES_CHANGED);
		}
		const position = { generation: rows.at(-1)?.generation ?? 1, seq: log.entries.length };
		return { change, position };
	}

	/** A device from before version 2 starts a new log before it does anything else. */
	private refuseOld(mine: DeviceLogRow[], device: string): void {
		const added = mine.find((row) => row.device === device);
		const keys = added && parseSigned(DeviceEntrySchema, added)?.add;
		if (keys && !isCurrent(keys)) throw new BadRequestException(UPDATE);
	}

	private byGeneration(rows: DeviceLogRow[]): Signed[][] {
		const logs = new Map<number, Signed[]>();
		for (const { generation, body, signature, follows_signature } of rows) {
			const entry = { body, signature, ...(follows_signature ? { follows_signature } : {}) };
			logs.set(generation, [...(logs.get(generation) ?? []), entry]);
		}
		return [...logs.values()];
	}

	private async current(did: string, rows?: DeviceLogRow[]): Promise<DeviceLog | null> {
		const [former, found] = await Promise.all([
			this.aliases.former(did),
			rows ?? this.logs.findLogs(did)
		]);
		const entries = this.byGeneration(found).at(-1);
		return entries ? readDeviceLog(former ? [did, former] : [did], entries) : null;
	}

	private async forgetRequest(did: string, device: string): Promise<void> {
		for (const request of await this.requests.findMany({ did })) {
			// Older devices ask again, with their new keys.
			const over = !isCurrent(request) || (await deviceId(request)) === device;
			if (over) await this.requests.delete(request.id);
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
					former: await this.aliases.former(person),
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
			this.refuseOld(await this.logs.findLogs(did), statement.by);
			const latest = await this.epochs.findLatest(channel.id);
			const [mine, theirs] = await this.logsOf(did, other);
			if (theirs.version < 2) {
				throw new BadRequestException('They have to open the new version of Slyng first');
			}
			if (!input.keys.every((k) => isSealedNow(k.sealed))) throw new BadRequestException(UPDATE);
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
				(
					[
						[did, mine],
						[other, theirs]
					] as const
				).flatMap(([who, log]) => [...trustedNow(log)].map((id) => [id, who] as const))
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
		this.refuseOld(await this.logs.findLogs(did), encrypted.device);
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
