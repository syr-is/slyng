import type { ClientDuplexStream, ServiceError } from '@grpc/grpc-js';
import { core, type Ending, type Session } from './core';
import { toSlyngError, type SlyngError } from './errors';
import type { Request, Rpc } from './rpc';
import { sleep } from './sleep';
import { BACKOFF_MS, GOODBYE_MS, HEARTBEAT_MS, MAX_BACKOFF_MS, SILENCE_MS } from './tables';
import type { ClientFrame, ServerFrame } from './wire';

/** How often things happen, shorter in the tests. */
export const TIMING = {
	heartbeatMs: HEARTBEAT_MS,
	/** Nothing at all from the server for this long: the line is dead. */
	silenceMs: SILENCE_MS,
	backoffMs: BACKOFF_MS,
	maxBackoffMs: MAX_BACKOFF_MS,
	/** After the bot's own key couldn't be looked up. Until then it signs nothing. */
	keyAgainMs: 5_000
};

export type EventName = Exclude<keyof ServerFrame, 'sequence' | 'viaBot'>;

interface Handlers {
	event(name: EventName, frame: ServerFrame): void;
	/** The stream is up. False when events were missed, and `ready` came again. */
	resumed(replayed: boolean): void;
	reconnecting(attempt: number, delayMs: number): void;
	/** No use trying again. */
	failed(error: SlyngError): void;
}

/** Keeps the event stream going. The core knows where it left off, and when to try again. */
export class Connection {
	#stream: ClientDuplexStream<Request<ClientFrame>, ServerFrame> | null = null;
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
		const session = new (core().live.Session)({
			silence: TIMING.silenceMs,
			backoff: TIMING.backoffMs,
			maxBackoff: TIMING.maxBackoffMs
		});
		while (!signal.aborted) {
			const ending = await this.#connect(session);
			if (signal.aborted) return;
			const then = session.ended(ending, Math.random());
			if (then.tag === 'give-up') {
				const call = ending.tag === 'refused' ? 'Connect' : undefined;
				return this.on.failed(toSlyngError(then.val, call));
			}
			const { attempt, delay } = then.val;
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

	#connect(session: Session): Promise<Ending> {
		return new Promise((resolve) => {
			const stream = this.rpc.connect();
			this.#stream = stream;
			const hello = session.hello(Date.now()) ?? {};

			const heartbeat = setInterval(() => {
				if (session.beat(Date.now())) stream.write({ heartbeat: {} });
				else finish({ tag: 'silent' });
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
				const now = Date.now();
				const { sequence, viaBot: _, ...events } = frame;
				// Only the one that happened is there.
				const event = Object.keys(events)[0] as EventName | undefined;
				if (event === 'disconnected') {
					finish({ tag: 'told', val: frame.disconnected! });
					return;
				}
				if (event === 'ready') {
					const again = session.ready(frame.ready!.sessionId, sequence, now);
					this.#open = true;
					this.on.event(event, frame);
					if (again) this.on.resumed(false);
					return;
				}
				if (event === 'resumed') {
					session.resumed(now);
					this.#open = true;
					this.on.resumed(true);
					return;
				}
				// Some are sent again after resuming, though they had arrived.
				const isNew = session.received(sequence, now);
				if (isNew && event && event !== 'heartbeat') this.on.event(event, frame);
			});
			stream.on('end', () => finish({ tag: 'closed' }));
			stream.on('error', (error: ServiceError) => finish(this.rpc.turnedDown(error)));

			stream.write({ hello });
		});
	}
}
