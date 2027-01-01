// The page around a dashboard: in the app, in a browser tab, and in a window or
// a sheet of the desktop and phone apps. It holds the
// dashboard in a frame, checks what it says, and speaks for the site. It has no
// session: only a grant for statements about this one dashboard.
(() => {
	const VERSION = '0.1';
	const HELLO_MS = 10_000;
	const MAX_SIZE = 16_384;
	const MAX_PER_SECOND = 20;
	const PAUSE_MS = 5_000;
	const HOUR_MS = 3_600_000;

	const el = (id) => document.getElementById(id);
	const [bar, main, note, question] = ['bar', 'main', 'note', 'question'].map(el);
	const root = document.documentElement;
	// Only the site itself can frame this page, so whoever does is the app.
	const app = window.parent === window ? null : window.parent;

	// The desktop and phone apps say how they show it: in a `window` or a `sheet`.
	const opened = new URLSearchParams(location.search);
	const shell = app ? null : opened.get('in');
	const ticket = location.hash.slice(1);
	history.replaceState(null, '', location.pathname);

	let session;
	let askAgainAt = 0;
	let askFriendsAgainAt = 0;
	let frame = null;
	let port = null;
	let helloTimer;
	/** Counts up with every `hello` and reload, so that a slow answer to an old one is dropped. */
	let round = 0;

	async function ask(path, body) {
		const res = await fetch(`/api/dashboards/${path}`, {
			method: 'POST',
			credentials: 'omit',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		});
		const answer = await res.json().catch(() => null);
		if (res.ok) return answer;
		const text = typeof answer?.message === 'string' ? answer.message : 'Something went wrong.';
		throw Object.assign(new Error(text), { code: answer?.code });
	}
	const statement = (nonce) => ask('statement', { grant: session.grant, nonce });

	// ── How it looks ──

	const darkMode = matchMedia('(prefers-color-scheme: dark)');
	const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
	const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });

	function hex(name) {
		canvas.fillStyle = getComputedStyle(root).getPropertyValue(name).trim();
		canvas.fillRect(0, 0, 1, 1);
		const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
		return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
	}
	function applyMode() {
		const dark = app
			? app.document.documentElement.classList.contains('dark')
			: shell
				? opened.get('mode') === 'dark'
				: darkMode.matches;
		root.classList.toggle('dark', dark);
	}
	const theme = () => ({
		mode: root.classList.contains('dark') ? 'dark' : 'light',
		colors: { background: hex('--background'), text: hex('--text'), accent: hex('--accent') },
		font_scale: parseFloat(getComputedStyle(root).fontSize) / 16,
		reduced_motion: lessMotion.matches
	});
	const context = () => ({
		surface: session.surface,
		language: navigator.language,
		visible: document.visibilityState === 'visible'
	});
	function restyle() {
		applyMode();
		port?.postMessage({ type: 'theme', ...theme() });
	}

	applyMode();
	darkMode.addEventListener('change', restyle);
	lessMotion.addEventListener('change', restyle);
	if (app) {
		new MutationObserver(restyle).observe(app.document.documentElement, {
			attributeFilter: ['class']
		});
	}
	document.addEventListener('visibilitychange', () =>
		port?.postMessage({ type: 'context', ...context() })
	);

	// ── The frame ──

	function hangUp() {
		round++;
		clearTimeout(helloTimer);
		port?.close();
		port = null;
	}
	/** Ends with a sentence in place of the dashboard. */
	function stop(text) {
		hangUp();
		frame?.remove();
		frame = null;
		if (question.open) question.close();
		note.textContent = text;
		note.hidden = false;
	}

	function load() {
		stop('Opening…');
		frame = document.createElement('iframe');
		frame.title = session.name;
		frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
		frame.allow =
			"camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'; fullscreen 'none'";
		frame.referrerPolicy = 'no-referrer';
		frame.src = session.src;
		// Shown once it has said hello, so nothing that isn't a dashboard ever is.
		frame.className = 'waiting';
		main.append(frame);
		new ResizeObserver(([entry]) => {
			const { width, height } = entry.contentRect;
			port?.postMessage({ type: 'resize', width, height });
		}).observe(frame);
		helloTimer = setTimeout(
			() => stop("The dashboard didn't answer. Reload to try again."),
			HELLO_MS
		);
	}

	function close(reason) {
		if (!frame) return leave();
		port?.postMessage({ type: 'closing', reason });
		frame.className = 'waiting';
		note.textContent = 'Closing…';
		note.hidden = false;
		// The second it has to save something.
		setTimeout(leave, port ? 1000 : 0);
	}
	function leave() {
		if (app) return app.postMessage({ type: 'slyng.dashboard.closed' }, location.origin);
		// The app catches this on its way and closes what it is in.
		if (shell) return location.assign('/dashboards/closed');
		stop('Closed. You can close this tab now.');
		bar.hidden = true;
		window.close();
	}

	// ── What the dashboard says ──

	let recent = [];
	let pausedUntil = 0;
	/** Whether a message is small enough and not one too many. */
	function acceptable(data, refuse) {
		const now = Date.now();
		if (now < pausedUntil) return false;
		recent = [...recent.filter((at) => at > now - 1000), now];
		if (recent.length > MAX_PER_SECOND) {
			pausedUntil = now + PAUSE_MS;
			refuse('too_many_messages');
			return false;
		}
		try {
			return !!data && typeof data === 'object' && JSON.stringify(data).length <= MAX_SIZE;
		} catch {
			return false;
		}
	}
	const isNonce = (value) => typeof value === 'string' && /^[\w-]{8,200}$/.test(value);
	const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 100;

	window.addEventListener('message', (event) => {
		if (!frame || event.source !== frame.contentWindow || event.origin !== session.origin) return;
		const refuse = (error) =>
			frame.contentWindow.postMessage({ type: 'slyng.dashboard.error', error }, session.origin);
		if (acceptable(event.data, refuse) && event.data.type === 'slyng.dashboard.hello') {
			void greet(event.data, refuse);
		}
	});

	async function greet({ versions, nonce }, refuse) {
		if (!Array.isArray(versions) || !isNonce(nonce)) return refuse('invalid_message');
		if (!versions.includes(VERSION)) return refuse('unsupported_version');
		hangUp();
		const mine = round;
		let signed;
		try {
			signed = await statement(nonce);
		} catch (err) {
			if (mine === round) stop(err.message);
			return;
		}
		if (mine !== round) return;
		const channel = new MessageChannel();
		port = channel.port1;
		port.onmessage = (event) => void receive(event.data, channel.port1);
		frame.contentWindow.postMessage(
			{
				type: 'init',
				version: VERSION,
				site: session.site,
				statement: signed,
				theme: theme(),
				context: context()
			},
			session.origin,
			[channel.port2]
		);
		frame.className = '';
		note.hidden = true;
	}

	const requests = {
		'link.open': ({ url }) => openLink(url),
		'profile.request': ({ nonce }) => shareProfile(nonce),
		'friends.request': ({ nonce }) => shareFriends(nonce),
		'statement.new': ({ nonce }) => {
			if (!isNonce(nonce)) throw 'invalid_message';
			return statement(nonce);
		}
	};
	async function receive(data, from) {
		if (from !== port) return;
		if (!acceptable(data, (error) => from.postMessage({ type: 'result', error }))) return;
		if (data.type === 'close') return close('dashboard');
		if (!Object.hasOwn(requests, data.type)) return;
		const answer = { type: 'result', id: data.id };
		try {
			if (!isId(data.id)) throw 'invalid_message';
			answer.value = await requests[data.type](data);
		} catch (err) {
			if (['expired', 'bot_not_here', 'not_registered'].includes(err?.code)) {
				if (from === port) stop(err.message);
				return;
			}
			answer.error = typeof err === 'string' ? err : (err?.code ?? 'failed');
		}
		if (from === port) from.postMessage(answer);
	}

	// ── What the person is asked, outside the frame ──

	/** Whether they said yes, or `less` if they chose that. The buttons sleep at first: a click meant for the dashboard can't hit them. */
	let waking;
	async function confirm(title, text, no, yes, less) {
		if (question.open) throw 'refused';
		el('question-title').textContent = title;
		el('question-text').textContent = text;
		const buttons = [el('no'), el('yes'), el('less')];
		[no, yes, less].forEach((label, i) => {
			buttons[i].textContent = label ?? '';
			buttons[i].hidden = !label;
			buttons[i].disabled = true;
		});
		return new Promise((answered) => {
			question.returnValue = '';
			buttons[0].onclick = () => question.close();
			buttons[1].onclick = () => {
				// Before it closes, which comes too late to still count as a click:
				// some browsers then refuse to open a link.
				answered(true);
				question.close('yes');
			};
			buttons[2].onclick = () => question.close('less');
			question.onclose = () =>
				answered(question.returnValue === 'less' ? 'less' : question.returnValue === 'yes');
			question.showModal();
			clearTimeout(waking);
			waking = setTimeout(() => {
				for (const button of buttons) button.disabled = false;
				if (question.open) buttons[0].focus();
			}, 500);
		});
	}

	let linkAgainAt = 0;
	async function openLink(address) {
		const url = typeof address === 'string' && URL.canParse(address) ? new URL(address) : null;
		if (url?.protocol !== 'https:') throw 'invalid_link';
		if (Date.now() < linkAgainAt) throw 'too_soon';
		if (!(await confirm(`Open ${url.host}?`, url.href, 'Cancel', 'Open'))) {
			// Or a page could bring it up again and again.
			linkAgainAt = Date.now() + 10_000;
			throw 'refused';
		}
		// A sheet has nowhere to open it. The phone app catches this and hands it on.
		if (shell === 'sheet') location.assign(url.href);
		else window.open(url.href, '_blank', 'noopener,noreferrer');
		return true;
	}

	/** A no, here or in the settings. Neither question comes again for an hour. */
	function friendsRefused() {
		session.shares_friends = false;
		askFriendsAgainAt = Date.now() + HOUR_MS;
	}
	function profileRefused() {
		// The friends went with it.
		if (session.shares_friends) friendsRefused();
		session.shares_profile = false;
		askAgainAt = Date.now() + HOUR_MS;
	}

	async function shareProfile(nonce) {
		if (!isNonce(nonce)) throw 'invalid_message';
		if (session.shares_profile) {
			const signed = await statement(nonce);
			if (signed.profile) return signed;
			// Taken back in the settings meanwhile, which counts as a no.
			profileRefused();
		}
		if (Date.now() < askAgainAt) throw 'too_soon';
		const yes = await confirm(
			`Tell ${session.bot_name} who you are?`,
			`It would get your ID, username, name and picture. ${session.bot_name} and its website can keep them. You can stop sharing in your settings.`,
			"Don't share",
			'Share'
		);
		if (!yes) askAgainAt = Date.now() + HOUR_MS;
		await ask('profile', { grant: session.grant, share: yes });
		session.shares_profile = yes;
		if (!yes) throw 'refused';
		return statement(nonce);
	}

	async function shareFriends(nonce) {
		if (!isNonce(nonce)) throw 'invalid_message';
		if (!session.in_server) throw 'not_in_server';
		if (session.shares_friends) {
			const signed = await statement(nonce);
			if (signed.friends) return signed;
			if (signed.profile) friendsRefused();
			else profileRefused();
		}
		// This question includes the profile, so a no to that one counts here as well.
		const again = session.shares_profile
			? askFriendsAgainAt
			: Math.max(askFriendsAgainAt, askAgainAt);
		if (Date.now() < again) throw 'too_soon';
		const who = session.shares_profile
			? 'It already knows who you are. It would also get'
			: 'It would get your ID, username, name and picture, and';
		const yes = await confirm(
			`Tell ${session.bot_name} who your friends are?`,
			`${who} the IDs of your friends in this server. Only friends who told ${session.bot_name} who they are themselves are in the list, so some may be missing. ${session.bot_name} and its website can keep all of this. You can stop sharing in your settings.`,
			"Don't share",
			'Share'
		);
		if (!yes) askFriendsAgainAt = Date.now() + HOUR_MS;
		await ask('friends', { grant: session.grant, share: yes });
		if (!yes) throw 'refused';
		session.shares_profile = session.shares_friends = true;
		return statement(nonce);
	}

	async function showAccess() {
		const { shares_profile, shares_friends, origin, bot_name } = session;
		const knows = shares_profile
			? 'It knows your ID, username, name and picture, because you agreed to share them.'
			: "It gets an ID that only this bot has for you, and doesn't learn who you are.";
		const friends = shares_friends
			? ' In a server, it also gets the IDs of your friends there who told it who they are.'
			: '';
		const stop = await confirm(
			`What ${new URL(origin).host} can see`,
			`${knows}${friends} Like any website, it sees your IP address. It can't read your messages or do anything as you. It is run by whoever made ${bot_name}, not by this site.`,
			'Close',
			shares_profile && 'Stop sharing',
			shares_friends && 'Stop sharing friends'
		);
		if (!stop) return;
		if (stop === 'less') {
			await ask('friends', { grant: session.grant, share: false });
			return friendsRefused();
		}
		await ask('profile', { grant: session.grant, share: false });
		profileRefused();
	}

	// ── Start ──

	async function start() {
		if (!ticket) return stop('Open this dashboard from the app.');
		session = await ask('session', { ticket });
		askAgainAt = session.ask_again_at ? Date.parse(session.ask_again_at) : 0;
		askFriendsAgainAt = session.ask_friends_again_at ? Date.parse(session.ask_friends_again_at) : 0;
		document.title = `${session.name} · ${session.bot_name}`;
		el('name').textContent =
			session.name === session.bot_name ? session.name : `${session.name} · ${session.bot_name}`;
		// The host as the browser writes it: other alphabets are shown as `xn--`.
		el('domain').textContent = new URL(session.origin).host;
		if (session.bot_avatar_url) {
			el('picture').src = `/api/proxy?url=${encodeURIComponent(session.bot_avatar_url)}`;
			el('picture').hidden = false;
		}
		el('reload').onclick = load;
		el('close').onclick = () => close('person');
		// A sheet has a button of its own for it, which presses this one.
		el('close').hidden = shell === 'sheet';
		el('access').onclick = () => showAccess().catch((err) => stop(err.message));
		bar.hidden = false;
		load();
	}
	start().catch((err) => stop(err.message));
})();
