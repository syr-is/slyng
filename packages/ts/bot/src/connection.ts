import { status, type ClientDuplexStream, type ServiceError } from '@grpc/grpc-js';
import { SlyngError } from './errors';
import { retryAfter, type Request, type Rpc } from './rpc';
import { sleep } from './sleep';
import type { ClientFrame, ServerFrame } from './wire';

/** How often things happen, shorter in the tests. */
export const TIMING = {
	heartbeatMs: 30_000,
	/** Nothing at all from the server for this long: the line is dead. */
	silenceMs: 75_000,
	backoffMs: 1_000,
	maxBackoffMs: 60_000
};
/** `login` gives up after this many. Once it worked, we never do. */
const LOGIN_ATTEMPTS = 5;
const GOODBYE_MS = 1_000;

export type EventName = Exclude<keyof ServerFrame, 'sequence' | 'viaBot'>;

interface Handlers {
	event(name: EventName, frame: ServerFrame): void;
	/** The stream is up. False when events were missed, and `ready` came again. */
	resumed(replayed: boolean): void;
	reconnecting(attempt: number, delayMs: number): void;
	/** No use trying again. */
	failed(error: SlyngError): void;
}

type Ending = { fatal: SlyngError } | { retryIn?: number; error?: SlyngError };

/** Keeps the event stream going, and picks up where it left off. */
export class Connection {
	#stream: ClientDuplexStream<Request<ClientFrame>, ServerFrame> | null = null;
	#session: string | null = null;
	#sequence = 0;
	#wasReady = false;
	#open = false;
	readonly #stop = new AbortController();

	constructor(
		private readonly rpc: Rpc,
		private readonly on: Handlers
	) {}

	get open(): boolean {
		return this.#open;
	}

	async run(): Promise<void> {
		const { signal } = this.#stop;
		let attempt = 0;
		while (!signal.aborted) {
			const ending = await this.#connect(() => (attempt = 0));
			if (signal.aborted) return;
			if ('fatal' in ending) return this.on.failed(ending.fatal);
			attempt++;
			if (!this.#wasReady && attempt >= LOGIN_ATTEMPTS) {
				return this.on.failed(
					ending.error ?? new SlyngError('unavailable', 'The server kept ending the connection')
				);
			}
			const longest = Math.min(TIMING.maxBackoffMs, TIMING.backoffMs * 2 ** (attempt - 1));
			// Spread out, or every bot would be back in the same second.
			const delay = ending.retryIn ?? Math.round(longest * (0.5 + Math.random() / 2));
			this.on.reconnecting(attempt, delay);
			await sleep(delay, signal);
		}
	}

	/** Dropped while there is no connection: it would be out of date afterwards. */
	send(frame: Request<ClientFrame>): boolean {
		if (!this.#open || !this.#stream) return false;
		this.#stream.write(frame);
		return true;
	}

	close(): void {
		this.#stop.abort();
		this.#open = false;
		const stream = this.#stream;
		if (!stream) return;
		// Ending it properly takes the bot offline at once. Just hanging up looks
		// like a dropped line, and the server would wait for it to come back.
		stream.end();
		setTimeout(() => stream.cancel(), GOODBYE_MS).unref();
	}

	#connect(connected: () => void): Promise<Ending> {
		return new Promise((resolve) => {
			const stream = this.rpc.connect();
			this.#stream = stream;
			let lastHeard = Date.now();

			const heartbeat = setInterval(() => {
				if (Date.now() - lastHeard > TIMING.silenceMs) {
					finish({ error: new SlyngError('timeout', 'The server went quiet') });
				} else {
					stream.write({ heartbeat: {} });
				}
			}, TIMING.heartbeatMs);

			const { signal } = this.#stop;
			const quiet = () => clearInterval(heartbeat);
			signal.addEventListener('abort', quiet);
			let finished = false;
			const finish = (ending: Ending) => {
				if (finished) return;
				finished = true;
				quiet();
				signal.removeEventListener('abort', quiet);
				this.#open = false;
				resolve(ending);
				stream.cancel();
			};

			stream.on('data', (frame: ServerFrame) => {
				if (finished || signal.aborted) return;
				lastHeard = Date.now();
				const { sequence, viaBot: _, ...events } = frame;
				// Only the one that happened is there.
				const event = Object.keys(events)[0] as EventName | undefined;
				if (event === 'disconnected') {
					const { reason, reconnect } = frame.disconnected!;
					const why = reason || 'The server ended the connection';
					finish(reconnect ? {} : { fatal: new SlyngError('bad_token', why) });
					return;
				}
				if (!event || event === 'heartbeat') return;
				if (event === 'ready') {
					const again = this.#wasReady;
					this.#session = frame.ready!.sessionId;
					this.#sequence = sequence;
					this.#wasReady = this.#open = true;
					connected();
					this.on.event(event, frame);
					if (again) this.on.resumed(false);
					return;
				}
				if (event === 'resumed') {
					this.#open = true;
					connected();
					this.on.resumed(true);
					return;
				}
				// Sent again after resuming, though it had arrived.
				if (sequence && sequence <= this.#sequence) return;
				if (sequence) this.#sequence = sequence;
				this.on.event(event, frame);
			});
			stream.on('end', () => finish({}));
			stream.on('error', (error: ServiceError) => finish(this.#ending(error)));

			stream.write({
				hello: this.#session ? { sessionId: this.#session, lastSequence: this.#sequence } : {}
			});
		});
	}

	#ending(error: ServiceError): Ending {
		const readable = this.rpc.error(error, 'Connect');
		const refused =
			error.code === status.UNAUTHENTICATED ||
			error.code === status.PERMISSION_DENIED ||
			// While a server restarts, whatever is in front of it may answer this.
			(error.code === status.UNIMPLEMENTED && !this.#wasReady);
		return refused ? { fatal: readable } : { error: readable, retryIn: retryAfter(error) };
	}
}
