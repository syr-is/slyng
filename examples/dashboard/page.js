import { connect } from './slyng-dashboard.js';

const el = (id) => document.getElementById(id);
let token;

async function post(path, body) {
	const res = await fetch(path, {
		method: 'POST',
		headers: token ? { Authorization: token } : {},
		body: JSON.stringify(body ?? {})
	});
	if (!res.ok) throw new Error(`${path}: ${res.status}`);
	return res.json();
}

function dress({ mode, colors }) {
	document.documentElement.style.colorScheme = mode;
	for (const [name, color] of Object.entries(colors)) {
		document.documentElement.style.setProperty(`--${name}`, color);
	}
}

/** Trades the site's statement for a session of our own server. */
async function signIn(visit, statement) {
	const session = await post('/session', { visit, statement });
	token = session.token;
	el('hello').textContent = session.name ? `Hello, ${session.name}` : 'Hello, whoever you are';
	el('count').textContent = session.clicks;
}

// Our server says which site is ours. The address of the page could name any.
const { visit, nonce, site } = await post('/start');
const app = await connect([site], nonce, (message) => {
	if (message.type === 'theme') dress(message);
});
dress(app.init.theme);
await signIn(visit, app.init.statement);

el('click').disabled = el('share').disabled = false;
el('click').onclick = async () => {
	el('count').textContent = (await post('/click')).clicks;
};
el('share').onclick = async () => {
	try {
		const next = await post('/start');
		await signIn(next.visit, await app.request('profile.request', { nonce: next.nonce }));
	} catch (err) {
		el('hello').textContent = `Still nobody (${err.message})`;
	}
};
