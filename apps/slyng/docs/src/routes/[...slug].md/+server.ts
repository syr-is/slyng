import { error } from '@sveltejs/kit';
import { toMarkdown } from '$lib/server/for-ai';
import { findPage, pages } from '$lib/server/pages';

export const prerender = true;
export const entries = () => pages.map(({ slug }) => ({ slug: slug || 'index' }));

export function GET({ params }) {
	const page = findPage(params.slug === 'index' ? '' : params.slug);
	if (!page) error(404, 'There is no page here');
	return new Response(toMarkdown(page), {
		headers: { 'Content-Type': 'text/markdown; charset=utf-8' }
	});
}
