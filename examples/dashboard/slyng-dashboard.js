/**
 * Talks to the app around a dashboard. `sites` are those your bot is on. Gives
 * back the first message, `init`, and `request` for asking the app something.
 */
export function connect(sites, nonce, onMessage = () => {}) {
	const site = new URLSearchParams(location.search).get('site');
	if (!sites.includes(site) || window.parent === window) {
		return Promise.reject(new Error('Open this page from the app'));
	}
	return new Promise((ready, failed) => {
		window.addEventListener('message', function first(event) {
			if (event.source !== window.parent || event.origin !== site) return;
			if (event.data?.type === 'slyng.dashboard.error') failed(new Error(event.data.error));
			if (event.data?.type !== 'init') return;
			window.removeEventListener('message', first);

			// From here on, only over this private channel.
			const [port] = event.ports;
			const waiting = new Map();
			port.onmessage = ({ data }) => {
				if (data.type !== 'result') return onMessage(data);
				const answer = waiting.get(data.id);
				waiting.delete(data.id);
				if (data.error) answer?.reject(new Error(data.error));
				else answer?.resolve(data.value);
			};
			const request = (type, members) =>
				new Promise((resolve, reject) => {
					const id = crypto.randomUUID();
					waiting.set(id, { resolve, reject });
					port.postMessage({ type, id, ...members });
				});
			ready({ init: event.data, request, close: () => port.postMessage({ type: 'close' }) });
		});
		window.parent.postMessage({ type: 'slyng.dashboard.hello', versions: ['0.1'], nonce }, site);
	});
}
