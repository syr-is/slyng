import { core, randomBytes } from './core';
import { trying } from './errors';
import { botService } from './rpc';

/** Whose key signs, and what allows it. */
export interface Identity {
	did: string;
	grant: string;
	site: string;
	/** The private key, as `newBotKey()` writes it. */
	key: string;
}
/** What the request doesn't say by itself. */
export interface Place {
	serverId?: string | null;
	/** For what two abilities can do. The first that fits otherwise. */
	action?: string;
	/** The action behind a message, before it is changed. */
	edits?: string | null;
}

let service: Record<string, { requestSerialize(value: unknown): Buffer }> | undefined;

/** Signs a request exactly as the site will read it, since that is what it compares. */
export async function signCall(
	method: string,
	request: unknown,
	who: Identity,
	{ serverId, action, edits }: Place = {}
): Promise<Uint8Array> {
	service ??= botService().service as unknown as NonNullable<typeof service>;
	const bytes = service[method].requestSerialize(request);
	const place = { serverId: serverId ?? undefined, action, edits: edits ?? undefined };
	return Buffer.from(
		trying(() => core().signing.signCall(method, bytes, who, place, Date.now(), randomBytes(36)))
	);
}
