import {
	idOf as hashIdOf,
	makeProof,
	newSeed,
	randomText,
	seedFromText,
	seedSigner,
	seedToText,
	signStatement,
	type AbilityId,
	type Grant,
	type GrantErrorCode,
	type GrantIdentity,
	type GrantRequest as RequestStatement,
	type IdentityStatement,
	type Signed,
	type Signer
} from '@slyng/key-trees';
import { ButtonBuilder } from './builders';
import { SlyngError, GrantError } from './errors';
import { idOf, type Ref } from './message-options';
import type { Rpc } from './rpc';
import type { Identity } from './signing';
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
export const newBotKey = (): string => seedToText(newSeed());

export function signerOf(key: string): Signer {
	const seed = seedFromText(key);
	if (!seed)
		throw new SlyngError('bad_key', 'The key should look like slyng_key_…, from newBotKey()');
	return seedSigner(seed);
}

/** Who signs for someone with this grant. */
export const identityOf = (grant: BotGrant): Identity => ({
	did: grant.did,
	grant: grant.id,
	site: grant.site,
	signer: signerOf(grant.key)
});

/** The key the bot has as itself. Registers it if the site knows none yet. */
export async function ownIdentity(rpc: Rpc, key: string, bot: string): Promise<Identity> {
	const signer = signerOf(key);
	let known = await rpc.call('GetKey');
	if (!known.key) {
		const { challenge, site } = await rpc.call('StartKey');
		const proof = await makeProof({ bot, site, challenge }, signer);
		known = await rpc.call('RegisterKey', { proof: JSON.stringify(proof) });
	}
	if (known.key !== signer.key || !known.grantId) {
		throw new SlyngError(
			'bad_key',
			'The site knows another key for this bot. Its creator can replace it on the page for developers'
		);
	}
	return { did: bot, grant: known.grantId, site: known.site, signer };
}

const LASTS_MS = 10 * 60_000;
/** News can get lost while the bot is away, so it also asks. */
const ASK_AGAIN_MS = 15_000;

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
	const { person, abilities = [], servers, days, returnTo, state } = options;
	const seed = newSeed();
	const now = Date.now();
	const expiresAt = new Date(now + LASTS_MS);
	const statement: RequestStatement = {
		type: 'syr.grant-request/0.1',
		bot: own.did,
		key: seedSigner(seed).key,
		site: own.site,
		person: idOf(person),
		identity: options.identity ?? (abilities.length ? 'site' : 'private'),
		abilities: abilities.map(({ id, why, required = false }) => ({ id, why, required })),
		...(servers && { servers: servers.map(idOf) }),
		depth: 0,
		suggested_days: days ?? null,
		...(returnTo !== undefined && { return_to: returnTo }),
		...(state !== undefined && { state }),
		issued_at: new Date(now).toISOString(),
		expires_at: expiresAt.toISOString(),
		nonce: randomText()
	};
	const signed = await signStatement(statement, own.signer);
	const { id, url } = await rpc.call('RequestGrant', { request: JSON.stringify(signed) });

	const wait = async (): Promise<GrantAnswer> => {
		while (true) {
			const left = +expiresAt - Date.now();
			const told = left > 0 ? await news(id, Math.min(left, ASK_AGAIN_MS)) : null;
			const update = told ?? (await rpc.call('GetGrantAnswer', { id }).catch(notFound)).answer;
			if (update) return read(update, seed);
			if (left <= 0) throw new SlyngError('timeout', 'Nobody answered the request in time');
		}
	};
	let answer: Promise<GrantAnswer> | undefined;
	return new GrantRequest(id, url, expiresAt, () => {
		answer ??= wait();
		return answer;
	});
}

function notFound(error: unknown): { answer?: GrantUpdate } {
	if (error instanceof SlyngError && error.code === 'not_found') return {};
	throw error;
}

function read(update: GrantUpdate, seed: Uint8Array): GrantAnswer {
	if (update.state === 'refused') throw new GrantError('request_refused');
	if (update.grant) {
		const grant = JSON.parse(update.grant) as Signed<Grant>;
		return {
			person: null,
			grant: {
				id: hashIdOf(grant),
				did: grant.did,
				site: grant.host,
				key: seedToText(seed),
				abilities: grant.abilities,
				servers: grant.servers ?? null,
				expiresAt: grant.expires_at
			}
		};
	}
	const statement = JSON.parse(update.statement ?? '{}') as Signed<IdentityStatement>;
	return {
		grant: null,
		person: {
			identity: statement.identity,
			id: statement.person,
			server: statement.server ?? null,
			statement
		}
	};
}
