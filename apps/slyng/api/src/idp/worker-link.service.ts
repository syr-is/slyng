import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
	Server,
	ServerCredentials,
	loadPackageDefinition,
	status,
	type ServerDuplexStream,
	type ServiceClientConstructor
} from '@grpc/grpc-js';
import { fromJSON } from '@grpc/proto-loader';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Subject } from 'rxjs';
import { WORKER_PROTO } from './worker-proto';

export interface WorkerReport {
	transferId: string;
	status: 'STATUS_UNSPECIFIED' | 'STATUS_WORKING' | 'STATUS_SETTLED';
	progress: number;
	etaSeconds?: number | null;
}

type Worker = ServerDuplexStream<WorkerReport, Record<string, never>>;

const definition = fromJSON(WORKER_PROTO as Parameters<typeof fromJSON>[0], {
	enums: String,
	defaults: true
});

export const TransfersClient = (
	loadPackageDefinition(definition) as unknown as {
		slyng: { worker: { v1: { Transfers: ServiceClientConstructor } } };
	}
).slyng.worker.v1.Transfers;

/** Worked out from the database password, which workers have anyway. */
export function workerToken(databasePassword: string): string {
	return createHmac('sha256', databasePassword).update('slyng-worker').digest('hex');
}

export function isWorker(authorization: unknown, databasePassword: string): boolean {
	const given = Buffer.from(typeof authorization === 'string' ? authorization : '');
	const wanted = Buffer.from(`Bearer ${workerToken(databasePassword)}`);
	return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/**
 * Where workers call in. It only carries news: jobs are in the database, so
 * everything still works, a little later, when nobody is connected.
 */
@Injectable()
export class WorkerLinkService implements OnModuleInit, OnModuleDestroy {
	private readonly logger = new Logger(WorkerLinkService.name);
	private readonly workers = new Set<Worker>();
	private readonly server = new Server({
		'grpc.keepalive_time_ms': 30_000,
		'grpc.keepalive_timeout_ms': 10_000
	});

	readonly reports = new Subject<WorkerReport>();
	/** The port it listens on, once it does. */
	port: number | null = null;

	constructor(private readonly config: ConfigService) {}

	async onModuleInit(): Promise<void> {
		this.server.addService(TransfersClient.service, {
			Connect: (worker: Worker) => this.connect(worker)
		});
		const address = `0.0.0.0:${this.config.get('WORKER_GRPC_PORT') || 5178}`;
		await new Promise<void>((done) =>
			this.server.bindAsync(address, ServerCredentials.createInsecure(), (err, port) => {
				if (err) this.logger.error(`No live progress of exports and imports: ${err.message}`);
				else {
					this.port = port;
					this.logger.log(`Workers can call in on port ${port}`);
				}
				done();
			})
		);
	}

	onModuleDestroy(): void {
		this.server.forceShutdown();
	}

	/** Tell every worker there is a new job. */
	wake(): void {
		for (const worker of this.workers) worker.write({});
	}

	private connect(worker: Worker): void {
		const [authorization] = worker.metadata.get('authorization');
		const password = this.config.get<string>('SURREALDB_PASS', 'slyng-dev-password');
		if (!isWorker(authorization, password)) {
			this.logger.warn(`Refused a worker from ${worker.getPeer()}: wrong token`);
			worker.emit('error', { code: status.UNAUTHENTICATED, details: 'Wrong token' });
			return;
		}
		this.workers.add(worker);
		const gone = () => this.workers.delete(worker);
		worker.on('data', (report: WorkerReport) => this.reports.next(report));
		worker.on('end', () => {
			gone();
			worker.end();
		});
		worker.on('cancelled', gone);
		worker.on('close', gone);
		worker.on('error', gone);
	}
}
