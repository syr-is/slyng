import {
	loadPackageDefinition,
	type ServiceClientConstructor,
	type ServiceDefinition
} from '@grpc/grpc-js';
import { fromJSON } from '@grpc/proto-loader';
import { BOT_PROTO } from './bot-proto';
import type { Fields } from './wire';

const definition = fromJSON(BOT_PROTO as Parameters<typeof fromJSON>[0], {
	keepCase: true,
	longs: Number,
	// Lists are always there; anything else only when it was sent.
	arrays: true,
	oneofs: true
});

export const BotClient = (
	loadPackageDefinition(definition) as unknown as {
		slyng: { bot: { v1: { Bot: ServiceClientConstructor } } };
	}
).slyng.bot.v1.Bot;

/** Turns an event into bytes once, however often it is sent or kept. */
export const encodeFrame = BotClient.service.Connect.responseSerialize as (frame: object) => Buffer;

/** Without the notes the decoder makes about fields that can be left out, such as `_title`. */
function sent(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sent);
	if (typeof value !== 'object' || value === null || Buffer.isBuffer(value)) return value;
	return Object.fromEntries(
		Object.entries(value).flatMap(([name, item]) =>
			name.startsWith('_') ? [] : [[name, sent(item)]]
		)
	);
}

/** Reads a request. A small one can unfold into very many objects, so only once its sender is known. */
export const decodeRequest = (name: string, bytes: Buffer): Fields =>
	sent(BotClient.service[name].requestDeserialize(bytes)) as Fields;

/**
 * The same service, with a stream that takes those bytes as they are, and
 * calls that arrive still packed.
 */
export const botService: ServiceDefinition = {
	...Object.fromEntries(
		Object.entries(BotClient.service).map(([name, method]) => [
			name,
			{ ...method, requestDeserialize: (bytes: Buffer) => bytes }
		])
	),
	Connect: { ...BotClient.service.Connect, responseSerialize: (bytes: Buffer) => bytes }
};
