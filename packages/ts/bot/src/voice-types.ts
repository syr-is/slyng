/**
 * What the rest of the package knows about calls. The code that joins them is
 * in ./voice and is only loaded by the first `channel.join()`, so that a bot
 * that only writes doesn't have to install or load any of it.
 */

export interface VoiceJoinOptions {
	channelId: string;
	/** Swaps our public key for the call's address and a token for it. */
	getAccess(publicKey: string): Promise<{ url: string; token: string }>;
}

export interface VoiceConnection {
	readonly channelId: string;
	leave(): void | Promise<void>;
	/** We are out of the call, by our own choice or not. */
	once(event: 'closed', listener: (reason: string) => void): unknown;
}

/** What ./voice/index.js has to export. */
export interface VoiceModule<C extends VoiceConnection = VoiceConnection> {
	Call: { join(options: VoiceJoinOptions): Promise<C> };
}
