import { fromJSON } from '@grpc/proto-loader';
import {
	actionsFor,
	callBody,
	CALLS,
	callToText,
	makeAction,
	TARGET_FIELDS,
	utf8,
	type ActionTarget,
	type CallName,
	type CallSpec,
	type Signer
} from '@slyng/key-trees';
import { BOT_PROTO } from './bot-proto';
import { botService } from './rpc';

/** Whose key signs, and what allows it. */
export interface Identity {
	did: string;
	grant: string;
	site: string;
	signer: Signer;
}
/** What the request doesn't say by itself. */
export interface Place {
	serverId?: string | null;
	/** For what two abilities can do. The first that fits otherwise. */
	action?: string;
	/** The action behind a message, before it is changed. */
	edits?: string | null;
}

type Fields = Record<string, unknown>;

/** Without the notes the decoder makes about fields that can be left out. */
function sent(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sent);
	if (typeof value !== 'object' || value === null) return value;
	return Object.fromEntries(
		Object.entries(value).flatMap(([name, item]) =>
			name.startsWith('_') ? [] : [[name, sent(item)]]
		)
	);
}

let services: { ours: ServiceDefinitions; theirs: ServiceDefinitions } | undefined;
type ServiceDefinitions = Record<
	string,
	{ requestSerialize(value: unknown): Buffer; requestDeserialize(bytes: Buffer): object }
>;

/** The request exactly as the site will read it, since that is what it compares. */
function asReceived(method: string, request: unknown): Fields {
	services ??= {
		ours: botService().service as unknown as ServiceDefinitions,
		theirs: fromJSON(BOT_PROTO as Parameters<typeof fromJSON>[0], {
			keepCase: true,
			longs: Number,
			arrays: true,
			oneofs: true
		})['slyng.bot.v1.Bot'] as unknown as ServiceDefinitions
	};
	const bytes = services.ours[method].requestSerialize(request);
	return sent(services.theirs[method].requestDeserialize(bytes)) as Fields;
}

export const isSignable = (method: string): method is CallName => Object.hasOwn(CALLS, method);

export async function signCall(
	method: CallName,
	request: unknown,
	{ signer, ...who }: Identity,
	{ serverId, action, edits = null }: Place = {}
): Promise<Uint8Array> {
	const fields = asReceived(method, request);
	fields.channel_id ??= fields.thread_id;
	const server = serverId ?? (fields.server_id as string | undefined);
	const spec: CallSpec = CALLS[method];
	const target: ActionTarget = server ? { server } : {};
	for (const part of spec.target) target[part] = String(fields[TARGET_FIELDS[part]]);
	const call = await makeAction(
		{
			...who,
			// Where nothing fits, the site says so better than we could.
			action: action ?? actionsFor(method, !!server)[0] ?? spec.actions[0],
			target,
			body: callBody(method, 'body' in fields ? (fields.body as Fields) : fields, edits)
		},
		signer
	);
	return utf8(callToText(call));
}
