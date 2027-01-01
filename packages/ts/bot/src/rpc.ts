import {
	credentials,
	loadPackageDefinition,
	Metadata,
	status,
	Client as GrpcClient,
	type ClientDuplexStream,
	type ServiceClientConstructor,
	type ServiceError
} from '@grpc/grpc-js';
import { fromJSON } from '@grpc/proto-loader';
import { ACTION_METADATA } from '@slyng/key-trees';
import { BOT_PROTO } from './bot-proto';
import { GrantError, SlyngError, toSlyngError } from './errors';
import { sleep } from './sleep';
import type { ClientFrame, Methods, ServerFrame } from './wire';

const DEADLINE_MS = 30_000;
/** More rate limits in a row than this and something else is wrong. */
const ATTEMPTS = 6;
/** The first message holds every channel the bot can read. */
const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;

/** A request leaves out whatever it doesn't set. */
export type Request<T> = T extends (infer U)[]
	? Request<U>[]
	: T extends object
		? { [K in keyof T]?: Request<T[K]> }
		: T;

type Json = Record<string, unknown>;
const camel = (name: string) => name.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const isObject = (value: unknown): value is Json =>
	!!value && typeof value === 'object' && !Array.isArray(value);

/** Only field numbers are sent, so the names can be the ones JavaScript likes. */
function camelNames(node: Json): Json {
	const entries = Object.entries(node).map(([key, value]): [string, unknown] => {
		if (!isObject(value)) return [key, value];
		if (key === 'fields') {
			return [key, Object.fromEntries(Object.entries(value).map(([n, f]) => [camel(n), f]))];
		}
		if (key === 'oneofs') {
			const oneofs = Object.entries(value as Record<string, { oneof: string[] }>);
			return [
				key,
				Object.fromEntries(oneofs.map(([n, { oneof }]) => [camel(n), { oneof: oneof.map(camel) }]))
			];
		}
		return [key, camelNames(value)];
	});
	return Object.fromEntries(entries);
}

/** @internal The `Bot` service with camelCase fields. The tests serve the same one. */
export function botService(): ServiceClientConstructor {
	const definition = fromJSON(camelNames(BOT_PROTO), {
		keepCase: true,
		longs: Number,
		defaults: true
	});
	const loaded = loadPackageDefinition(definition) as unknown as {
		slyng: { bot: { v1: { Bot: ServiceClientConstructor } } };
	};
	return loaded.slyng.bot.v1.Bot;
}

const isLocal = (host: string) =>
	host === 'localhost' ||
	host.endsWith('.localhost') ||
	host === '[::1]' ||
	/^127\.\d+\.\d+\.\d+$/.test(host);

/** Where a url points, and whether the way there is encrypted. */
export function parseUrl(
	input: string,
	allowInsecure = false
): { address: string; secure: boolean } {
	let url: URL;
	try {
		url = new URL(input);
	} catch {
		throw new SlyngError('bad_url', 'The url should look like https://app.slyng.gg');
	}
	const secure = url.protocol === 'https:';
	if (!secure && url.protocol !== 'http:') {
		throw new SlyngError('bad_url', 'The url has to start with https:// or http://');
	}
	if (!secure && !allowInsecure && !isLocal(url.hostname)) {
		throw new SlyngError(
			'insecure_url',
			`The token would travel unencrypted to ${url.hostname}. Use https://, or set allowInsecure if you trust the network in between`
		);
	}
	return { address: `${url.hostname}:${url.port || (secure ? 443 : 80)}`, secure };
}

/** Milliseconds the server asked us to wait, if it did. */
export function retryAfter(error: ServiceError): number | undefined {
	if (error.code !== status.RESOURCE_EXHAUSTED) return undefined;
	const [value] = error.metadata?.get('retry-after-ms') ?? [];
	const ms = Number(value);
	return value !== undefined && Number.isFinite(ms) && ms >= 0 ? ms : undefined;
}

type Unary = (
	request: unknown,
	metadata: Metadata,
	options: { deadline: number },
	done: (error: ServiceError | null, answer: unknown) => void
) => void;

export class Rpc {
	readonly #token: string;
	readonly #client: GrpcClient;
	readonly #closed = new AbortController();
	/** Signs what the bot does as itself, once it has a key. */
	sign?: (method: string, request: unknown) => Promise<Uint8Array | undefined> | undefined;

	constructor(url: string, token: string, allowInsecure?: boolean) {
		const { address, secure } = parseUrl(url, allowInsecure);
		this.#token = token;
		this.#client = new (botService())(
			address,
			secure ? credentials.createSsl() : credentials.createInsecure(),
			{
				'grpc.max_receive_message_length': MAX_MESSAGE_BYTES,
				'grpc.max_reconnect_backoff_ms': 10_000
			}
		);
	}

	#metadata(waitForReady: boolean): Metadata {
		const metadata = new Metadata({ waitForReady });
		metadata.set('authorization', `Bot ${this.#token}`);
		return metadata;
	}

	/**
	 * Waits while the server is away, which is safe as nothing was sent yet.
	 * After that only reads are tried again: a message may have gone through.
	 */
	async call<M extends keyof Methods>(
		method: M,
		request: Request<Methods[M][0]> = {} as Request<Methods[M][0]>,
		/** Signs it for someone. Asked each time, as a signature only works once. */
		signFor?: () => Promise<Uint8Array | undefined>
	): Promise<Methods[M][1]> {
		let sign = signFor ?? (() => this.sign?.(method, request));
		const isRead = /^(Get|List|Search)/.test(method);
		for (let attempt = 1; ; attempt++) {
			if (this.#closed.signal.aborted)
				throw new SlyngError('destroyed', 'The client was destroyed');
			try {
				return await this.#once(method, request, await sign());
			} catch (e) {
				const error = e as ServiceError;
				// What it does as itself also works without, and nothing was done yet. An edit a moment
				// ago or a wrong clock is enough for a signature not to fit.
				const failed = toSlyngError(error, this.#token, method);
				if (!signFor && failed instanceof GrantError) {
					signFor = async () => undefined;
					sign = signFor;
					continue;
				}
				let wait = retryAfter(error);
				if (isRead && error.code === status.UNAVAILABLE) wait = 250 * 2 ** attempt;
				if (wait === undefined || attempt === ATTEMPTS) {
					throw failed;
				}
				await sleep(wait, this.#closed.signal);
			}
		}
	}

	#once<M extends keyof Methods>(
		method: M,
		request: unknown,
		action?: Uint8Array
	): Promise<Methods[M][1]> {
		const metadata = this.#metadata(true);
		if (action) metadata.set(ACTION_METADATA, Buffer.from(action));
		return new Promise((resolve, reject) => {
			const call = (this.#client as unknown as Record<string, Unary>)[method];
			call.call(
				this.#client,
				request,
				metadata,
				{ deadline: Date.now() + DEADLINE_MS },
				(error, answer) => (error ? reject(error) : resolve(answer as Methods[M][1]))
			);
		});
	}

	connect(): ClientDuplexStream<Request<ClientFrame>, ServerFrame> {
		const { Connect } = this.#client as unknown as {
			Connect(metadata: Metadata): ClientDuplexStream<Request<ClientFrame>, ServerFrame>;
		};
		return Connect.call(this.#client, this.#metadata(false));
	}

	error(error: ServiceError, call?: string): SlyngError {
		return toSlyngError(error, this.#token, call);
	}

	close(): void {
		this.#closed.abort();
		this.#client.close();
	}
}
