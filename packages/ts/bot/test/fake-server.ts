import {
	Metadata,
	Server,
	ServerCredentials,
	status,
	type sendUnaryData,
	type ServerDuplexStream,
	type ServerUnaryCall
} from '@grpc/grpc-js';
import { once } from 'node:events';
import { botService, type Request } from '../src/rpc';
import { Client, type ClientEvents, type ClientOptions } from '../src/index';
import type * as wire from '../src/wire';

export const TOKEN = 'slyng_bot_secret';
export const ME = 'did:syr:bot';
export const ANN = 'did:syr:ann';

export class Refusal extends Error {
	constructor(
		readonly code: status,
		message = 'No',
		readonly retryAfterMs?: number,
		readonly missing?: string,
		readonly grantCode?: string
	) {
		super(message);
	}
	toStatus() {
		const metadata = new Metadata();
		if (this.retryAfterMs !== undefined) metadata.set('retry-after-ms', String(this.retryAfterMs));
		if (this.missing) metadata.set('missing-permission', this.missing);
		if (this.grantCode) metadata.set('slyng-error', this.grantCode);
		return { code: this.code, details: this.message, metadata };
	}
}

type Handlers = {
	[M in keyof wire.Methods]?: (request: wire.Methods[M][0]) => Request<wire.Methods[M][1]>;
};
type Stream = ServerDuplexStream<wire.ClientFrame, Request<wire.ServerFrame>>;

export const user = (id: string, more: Partial<wire.User> = {}): wire.User => ({
	id,
	username: id.split(':').pop(),
	bot: id === ME,
	...more
});
export const channel = (id: string, more: Partial<wire.Channel> = {}): wire.Channel => ({
	id,
	type: 'text',
	name: id.split(':').pop(),
	serverId: 'server:1',
	position: 0,
	createdAt: '2026-01-01T00:00:00.000Z',
	...more
});
let made = 0;
export const message = (more: Request<wire.Message> = {}): Request<wire.Message> => ({
	id: `message:${++made}`,
	channelId: 'channel:general',
	senderId: ANN,
	type: 'text',
	content: 'hi',
	createdAt: new Date().toISOString(),
	...more
});
export const server = (id = 'server:1'): Request<wire.Server> => ({
	id,
	name: 'Home',
	ownerId: ANN,
	memberCount: 2,
	createdAt: '2026-01-01T00:00:00.000Z'
});

/** Serves the real service definition, over the network, with made-up answers. */
export class FakeServer {
	readonly calls: { method: string; request: Record<string, unknown>; action?: Buffer }[] = [];
	readonly frames: wire.ClientFrame[] = [];
	readonly hellos: wire.Hello[] = [];
	/** The ones that are open, newest last. */
	streams: Stream[] = [];
	/** How many said goodbye instead of just hanging up. */
	goodbyes = 0;
	on: Handlers = { GetUser: ({ userId }) => user(userId) };
	/** What a new connection gets. Ready, unless a test says otherwise. */
	onHello: (hello: wire.Hello, stream: Stream) => void = (_, stream) => this.ready(stream);
	sequence = 0;
	#server = new Server();
	port = 0;

	async start(port = 0): Promise<this> {
		const { service } = botService();
		const handlers: Record<string, unknown> = {
			Connect: (stream: Stream) => this.#connect(stream)
		};
		for (const method of Object.keys(service)) {
			if (method === 'Connect') continue;
			handlers[method] = (
				call: ServerUnaryCall<Record<string, unknown>, unknown>,
				done: sendUnaryData<unknown>
			) => this.#unary(method, call, done);
		}
		this.#server.addService(service, handlers as never);
		this.port = await new Promise<number>((resolve, reject) =>
			this.#server.bindAsync(
				`127.0.0.1:${port}`,
				ServerCredentials.createInsecure(),
				(error, bound) => (error ? reject(error) : resolve(bound))
			)
		);
		return this;
	}
	get url(): string {
		return `http://127.0.0.1:${this.port}`;
	}

	#allowed = (metadata: Metadata) => metadata.get('authorization')[0] === `Bot ${TOKEN}`;

	#unary(
		method: string,
		{ request, metadata }: ServerUnaryCall<Record<string, unknown>, unknown>,
		done: sendUnaryData<unknown>
	) {
		if (!this.#allowed(metadata)) return done(new Refusal(status.UNAUTHENTICATED).toStatus());
		const [action] = metadata.get('slyng-action-bin') as Buffer[];
		this.calls.push({ method, request, action });
		try {
			const answer = (this.on as Record<string, (r: unknown) => unknown>)[method];
			if (!answer) throw new Refusal(status.UNIMPLEMENTED, `${method} is not in this test`);
			done(null, answer(request));
		} catch (error) {
			if (!(error instanceof Refusal)) throw error;
			done(error.toStatus());
		}
	}

	#connect(stream: Stream) {
		if (!this.#allowed(stream.metadata)) {
			stream.emit('error', new Refusal(status.UNAUTHENTICATED).toStatus());
			return;
		}
		this.streams.push(stream);
		const gone = () => (this.streams = this.streams.filter((s) => s !== stream));
		stream.on('data', (frame: wire.ClientFrame) => {
			if (frame.hello) {
				this.hellos.push(frame.hello);
				this.onHello(frame.hello, stream);
			} else this.frames.push(frame);
			if (frame.heartbeat) stream.write({ sequence: 0, heartbeat: {} });
		});
		stream.on('end', () => {
			this.goodbyes++;
			gone();
			stream.end();
		});
		stream.on('cancelled', gone);
		stream.on('error', gone);
	}

	ready(stream: Stream, more: Request<wire.Ready> = {}) {
		stream.write({
			sequence: ++this.sequence,
			ready: {
				sessionId: 'session:1',
				user: user(ME),
				servers: [server()],
				channels: [
					channel('channel:general'),
					channel('channel:talk', { type: 'voice' }),
					channel('channel:dm', { type: 'direct', serverId: undefined, otherUserId: ANN })
				],
				...more
			}
		});
	}
	/** Something happens. */
	send(event: Request<wire.ServerFrame>) {
		this.streams.at(-1)!.write({ sequence: ++this.sequence, ...event });
	}
	/** What was asked of one method, in order. */
	asked<M extends keyof wire.Methods>(method: M): wire.Methods[M][0][] {
		return this.calls
			.filter((c) => c.method === method)
			.map((c) => c.request as unknown as wire.Methods[M][0]);
	}
	stop() {
		this.#server.forceShutdown();
	}
}

const open: { stop(): void }[] = [];
export async function fakeServer(port?: number): Promise<FakeServer> {
	const fake = await new FakeServer().start(port);
	open.push(fake);
	return fake;
}
export function newClient(fake: FakeServer, options: Partial<ClientOptions> = {}): Client {
	const client = new Client({ url: fake.url, ...options });
	open.push({ stop: () => client.destroy() });
	return client;
}
export async function connected(options: Partial<ClientOptions> = {}) {
	const fake = await fakeServer();
	const client = newClient(fake, options);
	await client.login(TOKEN);
	return { fake, client };
}
export function cleanUp() {
	for (const one of open.splice(0).reverse()) one.stop();
}

export const next = <E extends keyof ClientEvents>(client: Client, event: E) =>
	once(client, event as string) as unknown as Promise<ClientEvents[E]>;
export const until = async (ok: () => unknown) => {
	for (let i = 0; i < 400; i++) {
		if (ok()) return;
		await new Promise((r) => setTimeout(r, 5));
	}
	throw new Error('It never happened');
};
