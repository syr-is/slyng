import type {
	AbilityId,
	GrantErrorCode,
	GrantIdentity,
	IdentityStatement,
	Signed
} from '@slyng/key-trees';
import { ButtonBuilder } from './builders';
import { core, randomBytes } from './core';
import { SlyngError, trying } from './errors';
import { idOf, type Ref } from './message-options';
import type { Rpc } from './rpc';
import type { Identity } from './signing';
import { ASK_FOR_ANSWER_MS } from './tables';
import type { GrantUpdate } from './wire';

export type Ability = AbilityId;
export type { GrantIdentity };

/** What the bot wants to be allowed, and why, in words for the person. */
export interface AbilityRequest {
	id: Ability;
	why: string;
	/** Without it the bot is of no use. Everything else can be refused on its own. */
	required?: boolean;
}
export interface GrantRequestOptions {
	/** Who to ask: a DID or user, or the private ID that a dashboard gets. */
	person: Ref;
	/**
	 * How the bot may know them. `site` is their DID, and the only one that goes with
	 * abilities. The default is `site` with abilities, and `private` without.
	 */
	identity?: GrantIdentity;
	abilities?: AbilityRequest[];
	/** Only in these. Otherwise the person chooses among all that they share with the bot. */
	servers?: Ref[];
	/** What the bot suggests, up to 90. The person decides. */
	days?: number;
	/** Where the browser goes afterwards, on the website its creator set for the bot. */
	returnTo?: string;
	/** Comes back with `returnTo` as it is. */
	state?: string;
}

/**
 * What lets the bot act for someone. Plain data, so it can be stored as JSON. Whoever
 * has it and the bot's token can use it: keep both equally safe.
 */
export interface BotGrant {
	id: string;
	/** Who allowed it. */
	did: string;
	/** The site it is for, and the only one. */
	site: string;
	/** The private key for this grant alone. It was made here and never left. */
	key: string;
	abilities: string[];
	/** The only servers it covers, or null for all where both are. */
	servers: string[] | null;
	expiresAt: string | null;
}

/** Who someone is, as they let the site say it. */
export interface KnownPerson {
	identity: GrantIdentity;
	/** Their DID with `site`, and their private ID otherwise. */
	id: string;
	server: NonNullable<IdentityStatement['server']> | null;
	/** The same, signed by the site. */
	statement: Signed<IdentityStatement>;
}
/** One of the two: a grant if the bot asked for abilities, and who they are otherwise. */
export type GrantAnswer = { grant: BotGrant; person: null } | { grant: null; person: KnownPerson };

export interface GrantNews {
	grantId: string;
	/** `grant_revoked` or `grant_expired`, once it has ended. */
	code?: GrantErrorCode;
	/** When it will end. */
	expiresAt?: Date;
}

/** Makes a key for a bot. Keep it where you keep the token, and never send it to anyone. */
export const newBotKey = (): string => core().signing.newKey(randomBytes(32));

/** Throws if it isn't a key. */
const checkKey = (key: string) => trying(() => core().signing.publicKey(key));

/** Who signs for someone with this grant. */
export function identityOf({ did, id: grant, site, key }: BotGrant): Identity {
	checkKey(key);
	return { did, grant, site, key };
}

/** The key the bot has as itself. Registers it if the site knows none yet. */
export async function ownIdentity(rpc: Rpc, key: string, bot: string): Promise<Identity> {
	checkKey(key);
	let known = await rpc.call('GetKey');
	if (!known.key) {
		const { challenge, site } = await rpc.call('StartKey');
		const proof = core().signing.keyProof(bot, site, challenge, key);
		known = await rpc.call('RegisterKey', { proof });
	}
	trying(() => core().signing.checkOwnKey(key, known.key, !!known.grantId));
	return { did: bot, grant: known.grantId!, site: known.site, key };
}

/** A question to someone, good for 10 minutes and for one answer. */
export class GrantRequest {
	/** @internal */
	constructor(
		readonly id: string,
		/** Where the person answers. Only they can open it. */
		readonly url: string,
		readonly expiresAt: Date,
		private readonly wait: () => Promise<GrantAnswer>
	) {}

	/** A button that opens it, for a message to that person. */
	button(label = 'Choose what to allow'): ButtonBuilder {
		return new ButtonBuilder().setLabel(label).setStyle('link').setUrl(this.url);
	}
	/**
	 * What they allowed, which can be less than what was asked for. Throws a
	 * `GrantError` with `request_refused` if they refuse, and a `SlyngError` with
	 * `timeout` if they don't answer.
	 */
	answer(): Promise<GrantAnswer> {
		return this.wait();
	}
}

export async function askFor(
	rpc: Rpc,
	own: Identity,
	options: GrantRequestOptions,
	/** The next news about a request, or null after a while. */
	news: (request: string, withinMs: number) => Promise<GrantUpdate | null>
): Promise<GrantRequest> {
	const said = { ...options, person: idOf(options.person), servers: options.servers?.map(idOf) };
	const { request, key, expiresAt } = trying(() =>
		core().signing.ask(own, JSON.stringify(said), Date.now(), randomBytes(50))
	);
	const { id, url } = await rpc.call('RequestGrant', { request });

	const wait = async (): Promise<GrantAnswer> => {
		while (true) {
			const left = expiresAt - Date.now();
			const told = left > 0 ? await news(id, Math.min(left, ASK_FOR_ANSWER_MS)) : null;
			const update = told ?? (await rpc.call('GetGrantAnswer', { id }).catch(notFound)).answer;
			if (update) return read(update, key);
			if (left <= 0) throw new SlyngError('timeout', 'Nobody answered the request in time');
		}
	};
	let answer: Promise<GrantAnswer> | undefined;
	return new GrantRequest(id, url, new Date(expiresAt), () => {
		answer ??= wait();
		return answer;
	});
}

function notFound(error: unknown): { answer?: GrantUpdate } {
	if (error instanceof SlyngError && error.code === 'not_found') return {};
	throw error;
}

function read({ state, grant, statement }: GrantUpdate, key: string): GrantAnswer {
	const answer = trying(() => core().signing.readAnswer(state, grant, statement, key));
	if (answer.tag === 'grant') {
		const { servers = null, expiresAt = null, ...rest } = answer.val;
		return { person: null, grant: { ...rest, servers, expiresAt } };
	}
	const said = JSON.parse(answer.val) as Signed<IdentityStatement>;
	const { identity, person: id, server = null } = said;
	return { grant: null, person: { identity, id, server, statement: said } };
}
