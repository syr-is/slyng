import { AsyncLocalStorage } from 'node:async_hooks';

/** The signed action behind what is happening right now. */
export interface Acting {
	action_id: string;
	/** The key that signed it. */
	key: string;
	/** The bot that does it for the person. Absent if a bot acts as itself. */
	via_bot?: string;
}

/** Everything that happens because of one request knows which signature it goes back to. */
export const acting = new AsyncLocalStorage<Acting>();

/** For the record it makes: which bot it came through, and which action is behind it. */
export const signedBy = (): { action_id?: string; via_bot?: string } => {
	const now = acting.getStore();
	return now ? { action_id: now.action_id, ...(now.via_bot && { via_bot: now.via_bot }) } : {};
};
