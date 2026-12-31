import { WsOp } from '@slyng/types';
import type { ChannelRow } from './channel.repository';

/** News of a channel. Dashboard channels have an op of their own: see `WsOp.DASHBOARD_CHANNEL`. */
export function channelEvent(
	op: typeof WsOp.CHANNEL_CREATE | typeof WsOp.CHANNEL_UPDATE,
	channel: Partial<ChannelRow> | null
) {
	return { op: channel?.type === 'dashboard' ? WsOp.DASHBOARD_CHANNEL : op, d: channel };
}
