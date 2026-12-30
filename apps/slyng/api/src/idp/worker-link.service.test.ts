import { Metadata, credentials, status, type ClientDuplexStream } from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import type { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { join } from 'node:path';
import { firstValueFrom } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	TransfersClient,
	WorkerLinkService,
	isWorker,
	workerToken,
	type WorkerReport
} from './worker-link.service';

const PASSWORD = 'a database password';

describe('the worker token', () => {
	it('is the agreed one', () => {
		const token = createHmac('sha256', PASSWORD).update('slyng-worker').digest('hex');
		expect(workerToken(PASSWORD)).toBe(token);
		expect(isWorker(`Bearer ${token}`, PASSWORD)).toBe(true);
	});

	it.each([undefined, '', 'Bearer ', workerToken(PASSWORD), `Bearer ${workerToken('other')}`])(
		'refuses %s',
		(given) => expect(isWorker(given, PASSWORD)).toBe(false)
	);
});

describe('WorkerLinkService', () => {
	const env: Record<string, string> = { SURREALDB_PASS: PASSWORD, WORKER_GRPC_PORT: '0' };
	const link = new WorkerLinkService({
		get: (key: string) => env[key]
	} as unknown as ConfigService);
	let client: InstanceType<typeof TransfersClient>;

	beforeAll(async () => {
		await link.onModuleInit();
		client = new TransfersClient(`127.0.0.1:${link.port}`, credentials.createInsecure());
	});
	afterAll(() => {
		client.close();
		link.onModuleDestroy();
	});

	function connect(authorization?: string) {
		const metadata = new Metadata();
		if (authorization) metadata.set('authorization', authorization);
		return client.Connect(metadata) as ClientDuplexStream<Partial<WorkerReport>, object>;
	}

	it('speaks what worker.proto says', () => {
		const proto = loadSync(join(__dirname, '../../../../../packages/proto/worker.proto'), {
			enums: String,
			defaults: true
		});
		const [theirs] = Object.values(proto['slyng.worker.v1.Transfers']);
		const ours = TransfersClient.service.Connect;
		expect(ours).toMatchObject({
			path: theirs.path,
			requestStream: theirs.requestStream,
			responseStream: theirs.responseStream,
			requestType: { type: theirs.requestType.type },
			responseType: { type: theirs.responseType.type }
		});
		const report = {
			transferId: 'a',
			status: 'STATUS_SETTLED' as const,
			progress: 7,
			etaSeconds: 300
		};
		expect(ours.requestDeserialize(theirs.requestSerialize(report))).toEqual(
			theirs.requestDeserialize(ours.requestSerialize(report))
		);
	});

	it.each([undefined, `Bearer ${workerToken('wrong')}`])(
		'refuses a worker with %s',
		async (auth) => {
			const seen: WorkerReport[] = [];
			const listening = link.reports.subscribe((r) => seen.push(r));
			const call = connect(auth);
			const refused = new Promise<{ code: number }>((done) => call.on('error', done as never));
			call.write({ transferId: 'mine', status: 'STATUS_WORKING', progress: 1 });
			expect((await refused).code).toBe(status.UNAUTHENTICATED);
			listening.unsubscribe();
			expect(seen).toEqual([]);
		}
	);

	it('takes reports from a worker and wakes it', async () => {
		const call = connect(`Bearer ${workerToken(PASSWORD)}`);
		call.on('error', () => {});
		const woken = new Promise((done) => call.once('data', done));
		const first = firstValueFrom(link.reports);
		call.write({ transferId: 'abc', status: 'STATUS_WORKING', progress: 40 });
		const report = await first;
		expect(report).toMatchObject({ transferId: 'abc', status: 'STATUS_WORKING', progress: 40 });
		expect(report.etaSeconds ?? null).toBeNull();
		link.wake();
		await woken;

		const next = firstValueFrom(link.reports);
		call.write({ transferId: 'abc', status: 'STATUS_SETTLED', progress: 0, etaSeconds: 0 });
		expect(await next).toMatchObject({ status: 'STATUS_SETTLED', etaSeconds: 0 });
		call.end();
	});
});
