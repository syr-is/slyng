// Serves the web app. Other sites can't show it in a frame, where they could
// trick people into approving something they don't see.
import { createServer } from 'node:http';
import sirv from 'sirv';

const app = sirv('build', {
	single: true,
	etag: true,
	setHeaders(res) {
		res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
		res.setHeader('X-Frame-Options', 'DENY');
	}
});

createServer((req, res) =>
	app(req, res, () => {
		res.writeHead(404);
		res.end();
	})
).listen(5174, '0.0.0.0');
