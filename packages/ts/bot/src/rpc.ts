import {
	credentials,
	loadPackageDefinition,
	Metadata,
	Client as GrpcClient,
	type ClientDuplexStream,
	type ServiceClientConstructor,
	type ServiceError
} from '@grpc/grpc-js';
import { fromJSON } from '@grpc/proto-loader';
import { ACTION_METADATA } from '@slyng/key-trees';
import { BOT_PROTO } from './bot-proto';
import { core, refusalOf, type Ending } from './core';
import { SlyngError, toSlyngError, trying } from './errors';
import { sleep } from './sleep';
import { DEADLINE_MS, MAX_MESSAGE_BYTES } from './tables';
import type { ClientFrame, Methods, ServerFrame } from './wire';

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
	const scheme = url.protocol.slice(0, -1);
	return trying(() => core().calls.checkAddress(scheme, url.hostname, url.port, allowInsecure));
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
		for (let attempt = 1; ; attempt++) {
			if (this.#closed.signal.aborted)
				throw new SlyngError('destroyed', 'The client was destroyed');
			try {
				return await this.#once(method, request, await sign());
			} catch (e) {
				if (e instanceof SlyngError) throw e;
				const refusal = refusalOf(e as ServiceError);
				const next = core().calls.afterFailure(method, refusal, this.#token, attempt, !signFor);
				if (next.tag === 'give-up') throw toSlyngError(next.val, method);
				if (next.tag === 'wait') await sleep(next.val, this.#closed.signal);
				// As itself. What is done for a person is never sent without a signature.
				else sign = signFor = async () => undefined;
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

	/** An error of the live connection, for the core. */
	turnedDown(error: ServiceError): Ending {
		return { tag: 'refused', val: { refusal: refusalOf(error), token: this.#token } };
	}

	close(): void {
		this.#closed.abort();
		this.#client.close();
	}
}
