export type PlayerErrorCode =
	/** ffmpeg isn't installed. */
	| 'ffmpeg_missing'
	/** The rules in the options don't allow this source. */
	| 'source_refused'
	/** It couldn't be opened, or broke off for good. */
	| 'source_failed'
	/** Only files and recordings with a known length can be sought in. */
	| 'not_seekable'
	/** `play` or `stop` was called before this could start. */
	| 'stopped'
	/** The bot isn't in the call anymore. */
	| 'left';

export class PlayerError extends Error {
	override readonly name = 'PlayerError';

	constructor(
		readonly code: PlayerErrorCode,
		message: string
	) {
		super(message);
	}
}
