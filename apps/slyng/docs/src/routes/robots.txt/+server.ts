import { SITE } from '$lib/server/pages';

export const prerender = true;
export const GET = () =>
	new Response(`User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`, {
		headers: { 'Content-Type': 'text/plain; charset=utf-8' }
	});
