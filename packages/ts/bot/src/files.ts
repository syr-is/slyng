import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { basename, extname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SlyngError } from './errors';
import type { Rpc } from './rpc';
import { sleep } from './sleep';
import type { Attachment } from './wire';

export interface FileData {
	/** Where it is on this computer, its bytes, or a stream of them. */
	data: string | Uint8Array | Readable;
	/** The name people see. A path brings its own. */
	name?: string;
	/** Such as `image/png`. Worked out from the name when left out. */
	type?: string;
	/** Of a stream, in bytes. Without it the whole stream is read into memory first. */
	size?: number;
	/** Of a picture or video, so apps can leave room for it. */
	width?: number;
	height?: number;
}
/** A path, bytes, a stream, or one of those with details. Never pass on a path someone sent you. */
export type FileInput = string | Uint8Array | Readable | FileData;

/** Storage can take a moment to show a file that was just sent. */
const FINISH_WITHIN_MS = 5 * 60_000;
/** Without a byte moving for this long, an upload is given up. */
const STALLED_MS = 60_000;

const TYPES: Record<string, string> = {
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

const isFileData = (file: FileInput): file is FileData =>
	typeof file === 'object' && !(file instanceof Uint8Array) && !(file instanceof Readable);

async function bytesOf(stream: Readable): Promise<Buffer> {
	const chunks: Buffer[] = [];
	for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array | string));
	return Buffer.concat(chunks);
}

function put(url: string, type: string, size: number, body: Readable): Promise<void> {
	const send = url.startsWith('https:') ? httpsRequest : httpRequest;
	return new Promise((resolve, reject) => {
		const request = send(url, {
			method: 'PUT',
			headers: { 'content-type': type, 'content-length': size }
		});
		const fail = (why: string) => {
			reject(new SlyngError('upload_failed', `The file could not be uploaded: ${why}`));
			request.destroy();
		};
		request.setTimeout(STALLED_MS, () => fail('storage stopped answering'));
		request.on('error', (error) => fail(error.message));
		request.on('close', () => fail('storage hung up'));
		request.on('response', (response) => {
			response.resume();
			const { statusCode = 0 } = response;
			if (statusCode >= 200 && statusCode < 300) resolve();
			else fail(`storage answered ${statusCode}`);
		});
		pipeline(body, request).catch((error: Error) => fail(error.message));
	});
}

export async function upload(rpc: Rpc, input: FileInput, channelId?: string): Promise<Attachment> {
	const file: FileData = isFileData(input) ? input : { data: input };
	const { data, width, height } = file;
	const filename = file.name ?? (typeof data === 'string' ? basename(data) : 'file');
	const mimeType =
		file.type ?? TYPES[extname(filename).slice(1).toLowerCase()] ?? 'application/octet-stream';

	let size: number;
	let body: () => Readable;
	if (typeof data === 'string') {
		size = (await stat(data)).size;
		// Only what was there when we looked, should the file still be growing.
		body = () => createReadStream(data, { end: size - 1 });
	} else if (data instanceof Readable && file.size !== undefined) {
		size = file.size;
		body = () => data;
	} else {
		const bytes = data instanceof Readable ? await bytesOf(data) : Buffer.from(data);
		size = bytes.length;
		body = () => Readable.from([bytes]);
	}
	if (!size) throw new SlyngError('invalid', `${filename} is empty`);

	const { uploadId, signedUrl } = await rpc.call('StartUpload', {
		filename,
		mimeType,
		size,
		channelId
	});
	await put(signedUrl, mimeType, size, body());

	const until = Date.now() + FINISH_WITHIN_MS;
	for (let wait = 1_000; ; wait = Math.min(wait * 1.5, 10_000)) {
		try {
			return await rpc.call('FinishUpload', { uploadId, width, height });
		} catch (error) {
			const code = error instanceof SlyngError && error.code;
			// Storage doesn't have it yet, or we never heard back. Asking twice does no harm.
			const again = code === 'unavailable' || code === 'conflict' || code === 'timeout';
			if (!again || Date.now() + wait > until) throw error;
		}
		await sleep(wait);
	}
}
