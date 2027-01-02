/** Encrypted files, opened in this browser for as long as they are on screen. */

import { onDestroy, untrack } from 'svelte';
import type { Attachment } from '../upload/upload-client';
import { proxied } from '../utils/proxy';
import { openFile } from './message-keys';

/** Anything bigger waits until somebody asks for it. */
const MAX_SHOWN = 25 * 1024 * 1024;

/** SVG is left out: it can carry scripts. */
const isMedia = ({ mime_type }: Attachment) => /^(image|video)\/(?!svg)/.test(mime_type);

/** Where its content is in this browser, decrypted if it has a key. */
export async function open(file: Attachment, type: string): Promise<string> {
	const res = await fetch(proxied(file.url));
	if (!res.ok) throw new Error("Couldn't download this file");
	const data = await res.arrayBuffer();
	const bytes = file.key ? await openFile(data, file.key) : data;
	return URL.createObjectURL(new Blob([bytes], { type }));
}

/** Call while a component starts. Files that aren't encrypted pass right through. */
export function showFiles(files: () => Attachment[]) {
	const urls = $state<Record<string, string>>({});
	const failed = $state<Record<string, true>>({});
	const started = new Set<string>();
	let gone = false;

	$effect(() => {
		for (const file of files()) {
			if (!file.key || !isMedia(file) || file.size > MAX_SHOWN || started.has(file.url)) continue;
			started.add(file.url);
			open(file, file.mime_type).then(
				(url) => {
					if (gone) URL.revokeObjectURL(url);
					else urls[file.url] = url;
				},
				() => (failed[file.url] = true)
			);
		}
	});
	onDestroy(() => {
		gone = true;
		for (const url of Object.values(untrack(() => urls))) URL.revokeObjectURL(url);
	});

	return {
		/** `shown`: as picture or video, at `url` once there is one. */
		view(file: Attachment): { shown: boolean; url?: string } {
			if (!file.key) return { shown: /^(image|video)\//.test(file.mime_type), url: file.url };
			if (!isMedia(file) || file.size > MAX_SHOWN || failed[file.url]) return { shown: false };
			return { shown: true, url: urls[file.url] };
		}
	};
}

export async function downloadFile(file: Attachment): Promise<void> {
	const url = await open(file, 'application/octet-stream');
	const link = document.createElement('a');
	link.href = url;
	link.download = file.filename;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
