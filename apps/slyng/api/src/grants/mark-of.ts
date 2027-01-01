import type { Accepted } from './grants.service';

/** What a record keeps of the action behind it, such as a message or an audit entry.
 * A bot that acts as itself is the author, so it isn't done through it. */
export const markOf = (
	signed: Accepted | null | undefined
): { action_id?: string; via_bot?: string } =>
	signed
		? {
				action_id: signed.action_id,
				...(signed.bot_did && signed.bot_did !== signed.did && { via_bot: signed.bot_did })
			}
		: {};
