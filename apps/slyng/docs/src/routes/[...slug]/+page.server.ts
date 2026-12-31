import { error } from '@sveltejs/kit';
import { toMarkdown } from '$lib/server/for-ai';
import { render } from '$lib/server/markdown';
import { findPage, pages } from '$lib/server/pages';

export const entries = () => pages.map(({ slug }) => ({ slug }));

export function load({ params }) {
	const page = findPage(params.slug);
	if (!page) error(404, 'There is no page here');
	const { body, ...about } = page;
	const at = pages.indexOf(page);
	const link = (other?: (typeof pages)[number]) =>
		other && { href: `/${other.slug}`, title: other.title };
	return {
		page: about,
		...render(body),
		markdown: toMarkdown(page),
		previous: link(pages[at - 1]),
		next: link(pages[at + 1])
	};
}
