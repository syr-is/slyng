import { loadPackageDefinition, type ServiceClientConstructor } from '@grpc/grpc-js';
import { fromJSON } from '@grpc/proto-loader';
import { BOT_PROTO } from './bot-proto';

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

/** The same service, with a stream that takes those bytes as they are. */
export const botService = {
	...BotClient.service,
	Connect: { ...BotClient.service.Connect, responseSerialize: (bytes: Buffer) => bytes }
};
