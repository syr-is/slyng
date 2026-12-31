import proto from '../../../../../../packages/proto/bot.proto?raw';

export const prerender = true;

export const GET = () => new Response(proto, { headers: { 'content-type': 'text/plain' } });
