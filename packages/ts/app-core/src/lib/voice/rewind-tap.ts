/** What the page and `call-worker` tell each other. */

export interface ToTap {
	/** As LiveKit calls it in the worker. */
	track: string;
	/** Copies come with this number. Null for no more of them. */
	run: number | null;
}

/** One encoded picture or packet of sound, decrypted. */
export interface FromTap {
	run: number;
	/** When it arrived, in milliseconds since 1970. */
	at: number;
	/** In the clock of its format, and it starts over at 2^32. */
	rtp: number;
	/** Whether a decoder can start with it. */
	key: boolean;
	data: ArrayBuffer;
}
