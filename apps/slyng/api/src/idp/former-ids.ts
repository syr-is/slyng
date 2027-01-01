import type { NextFunction, Request, Response } from 'express';
import type { IdentityAliasRepository } from './identity-alias.repository';

const IN_URL = /did(:|%3A)syr\1z6Mk[1-9A-HJ-NP-Za-km-z]{44}/gi;

/**
 * Asked about the ID itself, not about whoever has it now: its manifest, keys
 * and where it went. What devices sign must arrive as it was signed. A stored
 * file stays where it is, so its address goes on naming the older ID. A website
 * is answered with the client ID that it used.
 */
const LITERAL =
	/^\/(\.well-known|oauth|api\/identity\/[^/]+\/(document|rotations|moved)|api\/platform\/delegations|api\/(syr-)?proxy)(\/|\?|$)|\/encryption(\/|\?|$)/;

/**
 * Links, bookmarks and apps that were open go on using the ID someone had
 * before. It is replaced here, so that nothing behind this needs to know.
 */
export const useCurrentIds =
	(aliases: Pick<IdentityAliasRepository, 'current'>) =>
	(req: Request, _res: Response, next: NextFunction): void => {
		if (!LITERAL.test(req.url)) {
			req.url = req.url.replace(IN_URL, (found) => {
				const did = decodeURIComponent(found);
				const now = aliases.current(did);
				return now === did ? found : encodeURIComponent(now);
			});
			replaceIn(req.body, (did) => aliases.current(did));
		}
		next();
	};

/** Only values that are an ID as a whole. What someone writes stays as it is. */
function replaceIn(value: unknown, current: (did: string) => string): void {
	if (typeof value !== 'object' || value === null) return;
	const fields = value as Record<string, unknown>;
	for (const [key, item] of Object.entries(fields)) {
		if (typeof item !== 'string') replaceIn(item, current);
		else if (key !== 'content' && item.startsWith('did:syr:z6Mk')) fields[key] = current(item);
	}
}
