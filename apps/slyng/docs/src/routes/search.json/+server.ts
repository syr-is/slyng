import { json } from '@sveltejs/kit';
import { render } from '$lib/server/markdown';
import { pages, SECTIONS } from '$lib/server/pages';

export const prerender = true;

/** One entry for each heading, so that a result leads to the right part of a page. */
export const GET = () =>
	json(
		pages.flatMap((page) => {
			const { html } = render(page.body);
			const section = SECTIONS.find((s) => s.id === page.section)?.title ?? 'Slyng docs';
			const label = page.status === 'planned' ? 'Planned' : page.status === 'draft' ? 'Draft' : '';
			return html.split(/(?=<h[23] )/).map((part, i) => {
				const id = /^<h[23] id="([^"]*)"/.exec(part)?.[1];
				const text = (s: string) =>
					s
						.replace(/<button[\s\S]*?<\/button>/g, '')
						.replace(/<[^>]+>/g, ' ')
						.replace(/&lt;/g, '<')
						.replace(/&gt;/g, '>')
						.replace(/&quot;/g, '"')
						.replace(/&#39;/g, "'")
						.replace(/&amp;/g, '&')
						.replace(/\s+/g, ' ')
						.trim();
				const heading = id ? text(/^<h[23][\s\S]*?<\/h[23]>/.exec(part)![0]) : '';
				const body = text(part.replace(/^<h[23][\s\S]*?<\/h[23]>/, ''));
				return {
					id: `${page.slug}-${i}`,
					href: `/${page.slug}${id ? `#${id}` : ''}`,
					page: page.title,
					heading,
					section,
					label,
					text: i ? body : `${page.description} ${body}`
				};
			});
		})
	);
