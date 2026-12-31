import { pages, RELEASE, SECTIONS } from '$lib/server/pages';

export const prerender = true;

export const load = () => ({
	release: RELEASE,
	sections: SECTIONS.map(({ id, title }) => ({
		title,
		pages: pages
			.filter((p) => p.section === id)
			.map(({ slug, title, status }) => ({
				href: `/${slug}`,
				title: slug === id ? 'Overview' : title,
				label: status === 'planned' ? 'Planned' : status === 'draft' ? 'Draft' : null
			}))
	})).filter((s) => s.pages.length)
});
