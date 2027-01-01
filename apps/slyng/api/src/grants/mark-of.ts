import type { Accepted } from './grants.service';

/** What a record keeps of the action behind it, such as a message or an audit entry. */
export const markOf = (signed: Accepted | null | undefined) =>
	signed ? { action_id: signed.action_id, ...(signed.bot_did && { via_bot: signed.bot_did }) } : {};
