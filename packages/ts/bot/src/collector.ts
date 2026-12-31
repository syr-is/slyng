import { captureRejectionSymbol, EventEmitter } from 'node:events';
import type { Client, ClientEvents } from './client';
import type { SlyngError } from './errors';

export interface CollectorOptions<T> {
	/** Which ones count. All of them when left out. */
	filter?: (item: T) => boolean;
	/** Stop after this many milliseconds. */
	time?: number;
	/** Stop when nothing came for this many milliseconds. */
	idle?: number;
	/** Stop after this many. */
	max?: number;
}
/** Why a collector ended: one of these, or whatever you gave `stop()`. */
export type EndReason =
	| 'time'
	| 'idle'
	| 'max'
	| 'stopped'
	| 'deleted'
	| 'destroyed'
	| (string & {});

export interface CollectorEvents<T> {
	collect: [item: T];
	end: [collected: T[], reason: EndReason];
}

/** Gathers messages or interactions for a while. */
export class Collector<T> extends EventEmitter<CollectorEvents<T>> {
	readonly collected: T[] = [];
	#ended = false;
	#idle?: NodeJS.Timeout;
	readonly #cleanup: (() => void)[] = [];

	/** @internal */
	constructor(
		client: Client,
		event: 'messageCreate' | 'interactionCreate',
		pick: (item: ClientEvents['messageCreate' | 'interactionCreate'][0]) => T | null,
		gone: { channelId: string; messageId?: string },
		private readonly options: CollectorOptions<T> = {}
	) {
		super({ captureRejections: true });
		// An async listener that failed: the client's `error` event hears of it.
		Object.defineProperty(this, captureRejectionSymbol, {
			value: (error: SlyngError) => client.emit('error', error)
		});
		const listen = <E extends keyof ClientEvents>(
			name: E,
			run: (item: ClientEvents[E][0]) => void
		) => {
			const on = client as unknown as EventEmitter;
			on.on(name, run);
			this.#cleanup.push(() => on.off(name, run));
		};
		listen(event, (item) => {
			const picked = pick(item);
			if (picked !== null) this.#take(picked);
		});
		listen('channelDelete', ({ id }) => id === gone.channelId && this.stop('deleted'));
		listen('messageDelete', ({ id }) => id === gone.messageId && this.stop('deleted'));
		this.#cleanup.push(client._onDestroy(() => this.stop('destroyed')));

		if (options.time !== undefined) {
			const timer = setTimeout(() => this.stop('time'), options.time);
			this.#cleanup.push(() => clearTimeout(timer));
		}
		this.#restartIdle();
	}

	get ended(): boolean {
		return this.#ended;
	}

	stop(reason: EndReason = 'stopped'): void {
		if (this.#ended) return;
		this.#ended = true;
		clearTimeout(this.#idle);
		for (const undo of this.#cleanup) undo();
		this.emit('end', this.collected, reason);
	}

	#take(item: T): void {
		if (this.#ended || !(this.options.filter?.(item) ?? true)) return;
		this.collected.push(item);
		this.#restartIdle();
		this.emit('collect', item);
		if (this.collected.length >= (this.options.max ?? Infinity)) this.stop('max');
	}

	#restartIdle(): void {
		if (this.options.idle === undefined) return;
		clearTimeout(this.#idle);
		this.#idle = setTimeout(() => this.stop('idle'), this.options.idle);
	}
}

export type AwaitOptions<T> = Pick<CollectorOptions<T>, 'filter' | 'time'>;

/** The first one, or null when the time is up. */
export const firstOf = <T>(collector: Collector<T>): Promise<T | null> =>
	new Promise((resolve) => collector.once('end', ([first]) => resolve(first ?? null)));
