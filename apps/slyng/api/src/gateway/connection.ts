import type { WebSocket } from 'ws';

/**
 * Somewhere events go that isn't a WebSocket: a bot connected over gRPC. Hand
 * it to `ChatGateway.handleConnection`, `handleMessage` and `handleDisconnect`
 * just like a socket.
 */
export interface EventStream {
	readonly open: boolean;
	/** Dropped, and kept for a moment in case it comes back. */
	readonly waiting?: boolean;
	/** `event.d` is already in its wire form. */
	deliver(event: { op: number; d: unknown }): void;
	close(code: number, reason: string): void;
}

/** Close code: come straight back. Nothing is wrong. */
export const RECONNECT = 1012;

export type GatewayClient = WebSocket | EventStream;
