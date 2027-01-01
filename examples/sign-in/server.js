import { createServer } from 'node:http';
import { verifyLogoutToken } from '@slyng/bot/sign-in';
import * as oidc from 'openid-client';

const { SITE, ORIGIN, CLIENT_ID, CLIENT_SECRET, PORT = '3000' } = process.env;
if (!SITE || !ORIGIN || !CLIENT_ID || !CLIENT_SECRET) {
	throw new Error('Set SITE, ORIGIN, CLIENT_ID and CLIENT_SECRET');
}
const SCOPE = process.env.SCOPE || 'openid';
const BACK = `${ORIGIN}/signed-in`;
const site = new URL(SITE).origin;
// Without https only on your own computer.
const local = new URL(SITE).hostname === 'localhost';

const config = await oidc.discovery(
	new URL(site),
	CLIENT_ID,
	undefined,
	oidc.ClientSecretBasic(CLIENT_SECRET),
	{ execute: local ? [oidc.allowInsecureRequests] : [] }
);

/** Sign-ins that are under way, and people who are signed in. A real website would use a database. */
const started = new Map();
const sessions = new Map();

const cookieOf = (req) => /(?:^|; )visitor=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
const cookie = (value, seconds) =>
	`visitor=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${local ? '' : '; Secure'}`;
const escape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (content) => `<!doctype html>
<html lang="en">
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Example</title>
<style>:root { color-scheme: light dark } body { font: 1rem/1.5 system-ui; max-width: 30rem; margin: 4rem auto; padding: 0 1rem }</style>
${content}</html>`;

function home(req, res) {
	const person = sessions.get(cookieOf(req));
	res.setHeader('Content-Type', 'text/html; charset=utf-8');
	if (!person) {
		return res.end(page('<h1>Hello, stranger</h1><p><a href="/sign-in">Sign in with Slyng</a></p>'));
	}
	const name = person.slyng_server?.display_name ?? person.slyng_did ?? 'whoever you are';
	res.end(
		page(`<h1>Hello, ${escape(name)}</h1>
<p>Here you are <code id="account">${escape(person.sub)}</code>.</p>
<form method="post" action="/sign-out"><button>Sign out</button></form>`)
	);
}

/** Sends them to the site, and remembers what has to come back with this browser. */
async function start(req, res) {
	const visitor = oidc.randomState();
	const checks = {
		pkceCodeVerifier: oidc.randomPKCECodeVerifier(),
		expectedState: oidc.randomState(),
		expectedNonce: oidc.randomNonce()
	};
	started.set(visitor, checks);
	setTimeout(() => started.delete(visitor), 10 * 60_000).unref();
	const url = oidc.buildAuthorizationUrl(config, {
		redirect_uri: BACK,
		scope: SCOPE,
		state: checks.expectedState,
		nonce: checks.expectedNonce,
		code_challenge: await oidc.calculatePKCECodeChallenge(checks.pkceCodeVerifier),
		code_challenge_method: 'S256'
	});
	res.writeHead(303, { Location: url.href, 'Set-Cookie': cookie(visitor, 600) }).end();
}

/** They are back. The library checks state, nonce and iss, swaps the code and checks the ID token. */
async function finish(req, res) {
	const visitor = cookieOf(req);
	const checks = started.get(visitor);
	if (!checks) return res.writeHead(303, { Location: '/' }).end();
	// Gone first, so that it works only once.
	started.delete(visitor);
	const tokens = await oidc.authorizationCodeGrant(config, new URL(req.url, ORIGIN), checks);
	const session = oidc.randomState();
	sessions.set(session, tokens.claims());
	res.writeHead(303, { Location: '/', 'Set-Cookie': cookie(session, 86_400) }).end();
}

function signOut(req, res) {
	sessions.delete(cookieOf(req));
	res.writeHead(303, { Location: '/', 'Set-Cookie': cookie('', 0) }).end();
}

/** The site says that someone removed this website in their settings. */
async function signedOut(req, res) {
	let body = '';
	for await (const chunk of req) {
		body += chunk;
		if (body.length > 20_000) throw new Error('Too long');
	}
	const token = new URLSearchParams(body).get('logout_token') ?? '';
	const { sub } = await verifyLogoutToken(token, { site, clientId: CLIENT_ID });
	for (const [session, person] of sessions) if (person.sub === sub) sessions.delete(session);
	res.writeHead(204).end();
}

const routes = {
	'GET /': home,
	'GET /sign-in': start,
	'GET /signed-in': finish,
	'POST /sign-out': signOut,
	'POST /signed-out': signedOut
};

createServer(async (req, res) => {
	const route = `${req.method} ${new URL(req.url, ORIGIN).pathname}`;
	res.setHeader('Cache-Control', 'no-store');
	try {
		if (!Object.hasOwn(routes, route)) return res.writeHead(404).end();
		await routes[route](req, res);
	} catch (err) {
		// `error` is set if the site sent them back without a code, such as `access_denied`.
		console.error(err.error ?? err.message);
		res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
		res.end(page('<h1>That didn\'t work</h1><p><a href="/">Back</a></p>'));
	}
}).listen(Number(PORT), () => console.log(`Website on ${ORIGIN}`));
