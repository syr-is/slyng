import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { BOT_PORT } from './env';
import type { Person } from './people';

// The way anyone outside this project would: from the .proto alone.
const require = createRequire(new URL('../../api/package.json', import.meta.url));
const grpc = require('@grpc/grpc-js');
const loader = require('@grpc/proto-loader');
const definition = loader.loadSync(
	fileURLToPath(new URL('../../../../packages/proto/bot.proto', import.meta.url)),
	{ keepCase: true, longs: Number, enums: String, arrays: true, oneofs: true }
);
const { Bot: Client } = grpc.loadPackageDefinition(definition).slyng.bot.v1;
export const { status } = grpc;

/** A bot on the gRPC API. */
export class GrpcBot {
	readonly events: any[] = [];
	private readonly client = new Client(`127.0.0.1:${BOT_PORT}`, grpc.credentials.createInsecure(), {
		'grpc.max_receive_message_length': 16 * 1024 * 1024
	});
	stream: any;

	constructor(
		readonly did: string,
		readonly token: string
	) {}

	private get metadata() {
		const metadata = new grpc.Metadata();
		metadata.set('authorization', `Bot ${this.token}`);
		return metadata;
	}

	call<T = any>(name: string, request: object = {}): Promise<T> {
		return new Promise((resolve, reject) =>
			this.client[name](request, this.metadata, (err: unknown, reply: T) =>
				err ? reject(err) : resolve(reply)
			)
		);
	}

	async connect(hello: object = {}): Promise<any> {
		this.stream = this.client.Connect(this.metadata);
		this.stream.on('data', (event: any) => this.events.push(event));
		this.stream.on('error', () => {});
		this.stream.write({ hello });
	}

	of(kind: string): any[] {
		return this.events.filter((e) => e.event === kind).map((e) => e[kind]);
	}

	/** The first event of this kind that matches, once it is there. */
	async next(kind: string, matches: (event: any) => boolean = () => true): Promise<any> {
		await expect
			.poll(() => this.of(kind).some(matches), { message: `waiting for ${kind}` })
			.toBe(true);
		return this.of(kind).find(matches);
	}

	close(): void {
		this.stream?.end();
		this.client.close();
	}
}

export async function makeGrpcBot(owner: Person, name = 'Helper'): Promise<GrpcBot> {
	const username = `bot_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const made = await owner.ok('POST', '/bots', { username, display_name: name });
	return new GrpcBot(made.bot.did, made.token);
}
