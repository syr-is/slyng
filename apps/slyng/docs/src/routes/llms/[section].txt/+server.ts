import { bundle } from '$lib/server/for-ai';
import { SECTIONS } from '$lib/server/pages';

export const prerender = true;
export const entries = () => SECTIONS.map(({ id }) => ({ section: id }));
export const GET = ({ params }) =>
	new Response(bundle(params.section), {
		headers: { 'Content-Type': 'text/plain; charset=utf-8' }
	});
