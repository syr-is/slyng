// Made from packages/rust/slyng-bot-core by codegen/build.mjs.

/** A call may take this long. */
export const DEADLINE_MS = 30_000;
/** The first message holds every channel the bot can read. */
export const MAX_MESSAGE_BYTES = 67_108_864;
/** How often the bot says that it is still there. */
export const HEARTBEAT_MS = 30_000;
/** Nothing at all from the server for this long: the line is dead. */
export const SILENCE_MS = 75_000;
/** The first wait before connecting again. It doubles each time. */
export const BACKOFF_MS = 1_000;
/** The longest wait before connecting again. */
export const MAX_BACKOFF_MS = 60_000;
/** How long the server gets to say goodbye too. */
export const GOODBYE_MS = 1_000;
/** Older messages are forgotten, or a busy channel would fill the memory. */
export const MESSAGES_KEPT = 200;
/** The server hangs up on a bot that says too much at once. */
export const TYPING_AGAIN_MS = 3_000;
/** A message waits at most this long for its author's name. */
export const AUTHOR_WAIT_MS = 2_000;
/** After failing to look someone up, leave it for a while. */
export const LOOK_AGAIN_MS = 60_000;
/** The server says "changed" for someone who joined, too. Only a join is this fresh. */
export const JUST_JOINED_MS = 120_000;
/** So many answers to requests wait until somebody asks. */
export const ANSWERS_KEPT = 500;
/** News can get lost while the bot is away, so it also asks. */
export const ASK_FOR_ANSWER_MS = 15_000;
/** Storage can take a moment to show a file that was just sent. */
export const FINISH_UPLOAD_MS = 300_000;
/** Without a byte moving for this long, an upload is given up. */
export const UPLOAD_STALLED_MS = 60_000;

/** What a file is, by the end of its name. */
export const FILE_TYPES: Record<string, string> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
	avif: 'image/avif',
	svg: 'image/svg+xml',
	mp4: 'video/mp4',
	webm: 'video/webm',
	mov: 'video/quicktime',
	mp3: 'audio/mpeg',
	ogg: 'audio/ogg',
	opus: 'audio/ogg',
	wav: 'audio/wav',
	flac: 'audio/flac',
	m4a: 'audio/mp4',
	pdf: 'application/pdf',
	zip: 'application/zip',
	json: 'application/json',
	txt: 'text/plain',
	log: 'text/plain',
	md: 'text/markdown',
	csv: 'text/csv'
};

/** The same bits as in Slyng itself. */
export const PermissionFlags = {
	SEND_MESSAGES: 1n << 0n,
	READ_MESSAGES: 1n << 1n,
	MANAGE_MESSAGES: 1n << 2n,
	EMBED_LINKS: 1n << 3n,
	ATTACH_FILES: 1n << 4n,
	ADD_REACTIONS: 1n << 5n,
	MENTION_EVERYONE: 1n << 6n,
	MANAGE_EMOJIS: 1n << 7n,
	CREATE_POLLS: 1n << 8n,
	CONNECT: 1n << 10n,
	SPEAK: 1n << 11n,
	MUTE_MEMBERS: 1n << 12n,
	DEAFEN_MEMBERS: 1n << 13n,
	TIMEOUT_MEMBERS: 1n << 14n,
	REVIEW_APPLICATIONS: 1n << 15n,
	MANAGE_CHANNELS: 1n << 20n,
	MANAGE_ROLES: 1n << 21n,
	MANAGE_SERVER: 1n << 22n,
	CREATE_INVITES: 1n << 23n,
	KICK_MEMBERS: 1n << 24n,
	BAN_MEMBERS: 1n << 25n,
	MANAGE_INVITES: 1n << 26n,
	VIEW_REMOVED_MESSAGES: 1n << 27n,
	VIEW_AUDIT_LOG: 1n << 28n,
	VIEW_TRASH: 1n << 29n,
	ADMINISTRATOR: 1n << 30n,
	HARD_DELETE: 1n << 31n
} as const;
