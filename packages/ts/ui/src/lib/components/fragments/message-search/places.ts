import type { ContentKind } from '@slyng/types';

export interface SearchPerson {
	did: string;
	name: string;
}
export interface SearchChannel {
	id: string;
	name: string;
}

export const KIND_LABELS: Record<ContentKind, string> = {
	link: 'Link',
	image: 'Picture',
	video: 'Video',
	audio: 'Sound',
	file: 'File',
	embed: 'Embed',
	poll: 'Poll'
};
