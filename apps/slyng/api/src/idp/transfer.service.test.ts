import type { ConfigService } from '@nestjs/config';
import { WsOp, type Transfer } from '@slyng/types';
import { createHash } from 'node:crypto';
import { Subject } from 'rxjs';
import { RecordId } from 'surrealdb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TransferRow } from './transfer.repository';
import { TransferService, toTransfer } from './transfer.service';
import type { WorkerReport } from './worker-link.service';

const MAREN = 'did:syr:maren';
const TEO = 'did:syr:teo';

function row(id: string, changes: Partial<TransferRow> = {}): TransferRow {
	const at = new Date('2026-12-30T10:00:00Z');
	return {
		id: new RecordId('transfer', id),
		kind: 'export',
		status: 'working',
		active: id,
		key: `transfers/${id}.zip`,
		attempts: 1,
		created_at: at,
		updated_at: at,
		...changes
	};
}

const report = (transferId: string, changes: Partial<WorkerReport> = {}): WorkerReport => ({
	transferId,
	status: 'STATUS_WORKING',
	progress: 40,
	etaSeconds: 90,
	...changes
});

describe('toTransfer', () => {
	it('shows progress only while working, and prefers the live one', () => {
		const working = row('a', { progress: 10, eta_seconds: 200 });
		expect(toTransfer(working)).toMatchObject({ id: 'a', progress: 10, eta_seconds: 200 });
		expect(toTransfer(working, 0, report('a'))).toMatchObject({ progress: 40, eta_seconds: 90 });
		const unsure = report('a', { etaSeconds: undefined });
		expect(toTransfer(working, 0, unsure).eta_seconds).toBeNull();
		const ready = row('a', { status: 'ready', progress: 99, eta_seconds: 1 });
		expect(toTransfer(ready)).toMatchObject({ progress: 0, eta_seconds: null });
	});

	it('shows the place in the queue only while queued', () => {
		expect(toTransfer(row('a', { status: 'queued' }), 3).ahead).toBe(3);
		expect(toTransfer(row('a', { status: 'done' }), 3).ahead).toBe(0);
	});

	it('says when a finished one goes, and keeps the rest to itself', () => {
		const expires_at = new Date('2026-12-31T10:00:00Z');
		const secret = { token_hash: 'x', download_hash: 'y', locked_key: 'z', did: MAREN };
		const failed = toTransfer(row('a', { status: 'failed', error: 'No', expires_at, ...secret }));
		expect(failed).toEqual({
			id: 'a',
			kind: 'export',
			status: 'failed',
			progress: 0,
			eta_seconds: null,
			ahead: 0,
			size: null,
			error: 'No',
			result: null,
			created_at: '2026-12-30T10:00:00.000Z',
			expires_at: '2026-12-31T10:00:00.000Z'
		});
		expect(toTransfer(row('a', { status: 'queued', expires_at })).expires_at).toBeNull();
	});
});

describe('TransferService', () => {
	let rows: Map<string, TransferRow>;
	let sent: { to: string; id: string; d: Transfer }[];
	let reports: Subject<WorkerReport>;
	let discard: ReturnType<typeof vi.fn>;
	let service: TransferService;

	beforeEach(() => {
		rows = new Map();
		sent = [];
		reports = new Subject();
		discard = vi.fn(async () => []);
		const transfers = {
			get: async (id: string) => rows.get(id) ?? null,
			findQueued: async () => [...rows.values()].filter((r) => r.status === 'queued'),
			countQueuedBefore: async () => 0,
			discard
		};
		const gateway = {
			emitToUser: (to: string, { op, d }: { op: number; d: Transfer }) => {
				expect(op).toBe(WsOp.TRANSFER_UPDATE);
				sent.push({ to, id: d.id, d });
			}
		};
		const unused = {} as never;
		service = new TransferService(
			{ get: () => undefined } as unknown as ConfigService,
			transfers as never,
			{ reports } as never,
			unused,
			unused,
			unused,
			unused,
			unused,
			unused,
			unused,
			unused,
			gateway as never,
			{ moved: new Subject() } as never,
			{ fillTags: async () => {} } as never
		);
		service.onModuleInit();
	});

	const settle = () => new Promise((done) => setTimeout(done, 5));

	it('tells only the owner how it is going', async () => {
		rows.set('a', row('a', { did: MAREN }));
		rows.set('b', row('b', { did: TEO }));
		reports.next(report('a'));
		await settle();
		expect(sent.map(({ to, id }) => [to, id])).toEqual([[MAREN, 'a']]);
		expect(sent[0].d).toMatchObject({ progress: 40, eta_seconds: 90 });
	});

	it('tells nobody about moves, unknown jobs and late news', async () => {
		rows.set('move', row('move'));
		rows.set('ended', row('ended', { did: MAREN, status: 'ready' }));
		for (const id of ['move', 'ended', 'nothing']) reports.next(report(id));
		await settle();
		expect(sent).toEqual([]);
	});

	it('moves the queue up when a job starts or ends, not in between', async () => {
		rows.set('a', row('a', { did: MAREN }));
		rows.set('b', row('b', { did: TEO, status: 'queued' }));
		const toTeo = () => sent.filter((s) => s.to === TEO);
		reports.next(report('a'));
		await settle();
		expect(toTeo()).toHaveLength(1);
		reports.next(report('a', { progress: 41 }));
		await settle();
		expect(toTeo()).toHaveLength(1);
		rows.set('a', row('a', { did: MAREN, status: 'ready' }));
		reports.next(report('a', { status: 'STATUS_SETTLED' }));
		await settle();
		expect(toTeo()).toHaveLength(2);
		expect(sent.filter((s) => s.to === MAREN).at(-1)?.d.status).toBe('ready');
	});

	it("doesn't let anyone cancel somebody else's", async () => {
		rows.set('a', row('a', { did: MAREN }));
		rows.set('move', row('move'));
		for (const id of ['a', 'move', 'nothing']) {
			await expect(service.cancel(TEO, id)).rejects.toMatchObject({ status: 404 });
		}
		expect(discard).not.toHaveBeenCalled();
		await service.cancel(MAREN, 'a');
		expect(discard).toHaveBeenCalledWith({ did: MAREN, id: rows.get('a')?.id });
	});

	it('asks for the token of a move', async () => {
		const token_hash = createHash('sha256').update('right').digest('hex');
		rows.set('move', row('move', { kind: 'import', status: 'checked', token_hash }));
		rows.set('a', row('a', { did: MAREN }));
		expect((await service.moveStatus({ id: 'move', token: 'right' })).status).toBe('checked');
		for (const ref of [
			{ id: 'move', token: 'wrong' },
			{ id: 'a', token: '' },
			{ id: 'nothing', token: 'right' }
		]) {
			await expect(service.moveStatus(ref)).rejects.toMatchObject({ status: 404 });
		}
	});
});
