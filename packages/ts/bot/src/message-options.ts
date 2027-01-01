import {
	embedToWire,
	rowToWire,
	type Buildable,
	type ComponentData,
	type EmbedData,
	type RowData
} from './builders';
import { upload, type FileInput } from './files';
import type { Request, Rpc } from './rpc';
import type * as wire from './wire';

/** An id, or anything that has one. */
export type Ref = string | { readonly id: string };
export const idOf = (ref: Ref): string => (typeof ref === 'string' ? ref : ref.id);

export type Attachment = wire.Attachment;

export interface EditOptions {
	content?: string;
	/** An empty list takes them away. */
	embeds?: Buildable<EmbedData>[];
	/** Rows of buttons and menus. An empty list takes them away. */
	components?: (Buildable<RowData> | Buildable<ComponentData>[])[];
}
export interface MessageOptions extends EditOptions {
	/** The messages this one answers. */
	replyTo?: Ref | Ref[];
	/** Uploaded first, in this order. */
	files?: FileInput[];
	/** Files that are already on the server, for example from another message. */
	attachments?: Attachment[];
}

export function editToWire(input: string | EditOptions) {
	const { content, embeds, components } = typeof input === 'string' ? { content: input } : input;
	return {
		content,
		embeds: embeds?.map(embedToWire),
		components: components?.map((row) => rowToWire(Array.isArray(row) ? { components: row } : row)),
		clearEmbeds: embeds?.length === 0,
		clearComponents: components?.length === 0
	};
}

export async function bodyToWire(
	rpc: Rpc,
	/** Where its files are for. Left out if the bot can't see that place itself. */
	channelId: string | undefined,
	input: string | MessageOptions
): Promise<Request<wire.MessageBody>> {
	const { replyTo, files = [], attachments = [] } = typeof input === 'string' ? {} : input;
	// Before uploading, as a mistake in a builder shows here.
	const body = editToWire(input);
	const uploaded: Attachment[] = [];
	for (const file of files) uploaded.push(await upload(rpc, file, channelId));
	return {
		...body,
		replyTo: replyTo === undefined ? [] : [replyTo].flat().map(idOf),
		attachments: [...attachments, ...uploaded]
	};
}
