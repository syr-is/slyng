// Serves the built site. Tools that prefer Markdown get it, either by asking
// for `page.md` or by sending `Accept: text/markdown`.
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import sirv from 'sirv';

const root = new URL('./build', import.meta.url).pathname;
const site = sirv(root, {
	etag: true,
	setHeaders(res, path) {
		if (path.endsWith('.md')) res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
		if (/\.(txt|proto)$/.test(path)) res.setHeader('Content-Type', 'text/plain; charset=utf-8');
		if (/\.(json|md|txt|proto)$/.test(path)) res.setHeader('Access-Control-Allow-Origin', '*');
		if (path.startsWith('/_app/immutable/')) {
			res.setHeader('Cache-Control', 'public,max-age=31536000,immutable');
		}
	}
});

/** The app itself, which then says that there's no such page. */
const missing = readFileSync(join(root, '404.html'));

/** The Markdown version of a page, or null if this isn't a page. */
function markdownOf(pathname) {
	const path = normalize(pathname).replace(/\/+$/, '') || '/index';
	return existsSync(join(root, `${path}.md`)) ? `${path}.md` : null;
}

createServer((req, res) => {
	let markdown = null;
	try {
		markdown = markdownOf(decodeURIComponent(new URL(req.url, 'http://x').pathname));
	} catch {
		// Not an address we have, which sirv says better.
	}
	if (markdown) {
		res.setHeader('Vary', 'Accept');
		res.setHeader(
			'Link',
			`<${markdown}>; rel="alternate"; type="text/markdown", </llms.txt>; rel="describedby"; type="text/plain"`
		);
		const accept = req.headers.accept ?? '';
		if (accept.includes('text/markdown') && !accept.includes('text/html')) req.url = markdown;
	}
	site(req, res, () => {
		if ((req.headers.accept ?? '').includes('text/html')) {
			res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
			return res.end(missing);
		}
		res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
		res.end('There is no page here. All of them are listed at /llms.txt\n');
	});
}).listen(Number(process.env.PORT ?? 5177), '0.0.0.0');
