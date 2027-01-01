import type { IdentityAliasRepository } from './identity-alias.repository';
import { keyedHash } from './server-secret';

/**
 * What a bot knows someone by, here and on its website. Made from the oldest ID
 * of both, so it stays the same when either of them moves to a newer kind of ID.
 */
export function privateId(
	secret: string,
	aliases: Pick<IdentityAliasRepository, 'former'>,
	did: string,
	botDid: string
): string {
	const pair = [did, botDid].map((id) => aliases.former(id) ?? id).join('\n');
	return `pid_${keyedHash(secret, 'dashboard-private-id', pair)}`;
}
