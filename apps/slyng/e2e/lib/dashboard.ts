import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Frame, type FrameLocator, type Page } from '@playwright/test';
import type { BotDashboard } from '@slyng/types';
import type { Person } from './people';

/** The page of a bot's maker. Tests drive the rest of it, good or hostile, from inside. */
const PAGE = `<!doctype html><title>Scores</title><h1>Scoreboard</h1><p id="who"></p><script>
const site = new URLSearchParams(location.search).get('site');
window.heard = [];
addEventListener('message', ({ data, source, ports }) => {
	if (source !== parent) return;
	heard.push(data);
	if (data.type !== 'init') return;
	window.init = data;
	window.port = ports[0];
	port.onmessage = ({ data }) => heard.push(data);
	document.getElementById('who').textContent = data.statement.private_id;
});
window.hello = (nonce, versions = ['0.1']) =>
	parent.postMessage({ type: 'slyng.dashboard.hello', versions, nonce }, site);
window.ask = async (type, members = {}) => {
	const id = crypto.randomUUID();
	port.postMessage({ type, id, ...members });
	for (;;) {
		const answer = heard.find((m) => m.type === 'result' && m.id === id);
		if (answer) return answer;
		await new Promise((r) => setTimeout(r, 20));
	}
};
if (!location.pathname.startsWith('/silent')) hello('first-nonce');
</script>`;

/** A website on another origin, which notes who loads what. */
export async function startDashboard() {
	const requests: { path: string; referer?: string; cookie?: string }[] = [];
	const server = createServer((req, res) => {
		const { referer, cookie } = req.headers;
		requests.push({ path: req.url!, referer, cookie });
		res.setHeader('Content-Type', 'text/html');
		res.end(PAGE);
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	return {
		origin,
		url: `${origin}/slyng?theme=big`,
		requests,
		stop: () => {
			server.closeAllConnections();
			server.close();
		}
	};
}

/** A bot of `owner` with a dashboard, in no server yet. */
export async function makeDashboardBot(
	owner: Person,
	url: string,
	surfaces: BotDashboard['surfaces'] = ['channel', 'call', 'dm']
): Promise<{ did: string; token: string }> {
	const username = `scores_${crypto.randomUUID().slice(0, 8)}`;
	const { bot, token } = await owner.ok('POST', '/bots', { username, display_name: 'Umpire' });
	await owner.ok('PATCH', `/bots/${bot.did}`, { dashboard: { name: 'Scores', url, surfaces } });
	return { did: bot.did, token };
}

/** The site's page around a dashboard, in the app. */
export const around = (page: Page): FrameLocator => page.frameLocator('iframe[title="Scores"]');

/** The dashboard's own page, once it was greeted. */
export async function inside(page: Page, origin: string): Promise<Frame> {
	const find = () => page.frames().find((f) => f.url().startsWith(`${origin}/`));
	await expect.poll(async () => find()?.evaluate(() => !!(window as any).init)).toBe(true);
	return find()!;
}
