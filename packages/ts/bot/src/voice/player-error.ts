export type PlayerErrorCode =
	/** ffmpeg isn't installed. */
	| 'ffmpeg_missing'
	/** This ffmpeg can't make one of the formats. */
	| 'encoder_missing'
	/** The rules in the options don't allow this source. */
	| 'source_refused'
	/** It couldn't be opened, or broke off for good. */
	| 'source_failed'
	/** These subtitles are pictures. */
	| 'subtitles_not_text'
	/** More pictures, sound tracks or subtitles than one stream can have. */
	| 'too_many_tracks'
	/** Only files and recordings with a known length can be sought in. */
	| 'not_seekable'
	/** It is live, and can't be opened again later. */
	| 'not_pausable'
	/** The call shows a broadcast, which others may be watching too. */
	| 'shared'
	/** One of them is done by `@slyng/bot-media` and the other isn't. */
	| 'other_media'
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
