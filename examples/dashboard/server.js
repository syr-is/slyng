import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { verifyDashboardLaunch } from '@slyng/bot/dashboard';

const { SITE, ORIGIN, BOT_ID, PORT = '3000' } = process.env;
if (!SITE || !ORIGIN || !BOT_ID) throw new Error('Set SITE, ORIGIN and BOT_ID');

const file = (name) => readFileSync(new URL(name, import.meta.url));
const files = {
	'/slyng': ['text/html; charset=utf-8', file('page.html')],
	'/page.js': ['text/javascript', file('page.js')],
	'/slyng-dashboard.js': ['text/javascript', file('slyng-dashboard.js')]
};

/** Nonces we made, by a secret that only the page they are for knows. */
const nonces = new Map();
/** Signed-in pages, by their own token. A real dashboard would use a database. */
const sessions = new Map();
const clicks = new Map();

const secret = () => randomBytes(24).toString('base64url');

async function body(req) {
	let text = '';
	for await (const chunk of req) {
		text += chunk;
		if (text.length > 20_000) throw new Error('Too long');
	}
	return JSON.parse(text);
}

const routes = {
	/** The page asks for a nonce before it says hello. */
	'POST /start': () => {
		const [visit, nonce] = [secret(), secret()];
		nonces.set(visit, nonce);
		setTimeout(() => nonces.delete(visit), 10 * 60_000).unref();
		return { visit, nonce, site: new URL(SITE).origin };
	},
	/** It comes back with the site's statement and gets a session of ours. */
	'POST /session': async (req) => {
		const { visit, statement } = await body(req);
		const nonce = nonces.get(visit);
		if (!nonce) throw new Error('No such visit');
		// Gone first, so that it works only once.
		nonces.delete(visit);
		const { private_id, profile } = await verifyDashboardLaunch(statement, {
			site: SITE,
			audience: ORIGIN,
			bot: BOT_ID,
			nonce
		});
		const token = secret();
		sessions.set(token, private_id);
		return { token, name: profile?.display_name ?? null, clicks: clicks.get(private_id) ?? 0 };
	},
	'POST /click': (req) => {
		const person = sessions.get(req.headers.authorization);
		if (!person) throw new Error('Not signed in');
		clicks.set(person, (clicks.get(person) ?? 0) + 1);
		return { clicks: clicks.get(person) };
	}
};

createServer(async (req, res) => {
	const { pathname } = new URL(req.url, ORIGIN);
	// Only the site may show the page in a frame, and nobody anything else.
	const framedBy = pathname === '/slyng' ? new URL(SITE).origin : "'none'";
	res.setHeader(
		'Content-Security-Policy',
		`default-src 'self'; style-src 'unsafe-inline'; frame-ancestors ${framedBy}`
	);
	try {
		if (req.method === 'GET' && Object.hasOwn(files, pathname)) {
			const [type, content] = files[pathname];
			res.setHeader('Content-Type', type);
			return res.end(content);
		}
		const route = `${req.method} ${pathname}`;
		if (!Object.hasOwn(routes, route)) return res.writeHead(404).end();
		const answer = JSON.stringify(await routes[route](req));
		res.setHeader('Content-Type', 'application/json');
		res.end(answer);
	} catch (err) {
		console.error(err.message);
		res.writeHead(403).end();
	}
}).listen(Number(PORT), () => console.log(`Dashboard on ${ORIGIN}/slyng`));
