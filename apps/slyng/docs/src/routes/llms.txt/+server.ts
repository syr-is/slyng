import { llmsIndex } from '$lib/server/for-ai';

export const prerender = true;
export const GET = () =>
	new Response(llmsIndex(), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
