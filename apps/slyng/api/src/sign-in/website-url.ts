import type { ConfigService } from '@nestjs/config';
import { developing, ownAddresses } from '../dashboard/dashboard-url';

/** `http` on the person's own computer. Any program there can listen, and on any port. */
const LOOPBACK = /^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::\d{1,5})?(?=[/?]|$)/;
/** What the site adds to the address itself. */
const TAKEN = ['code', 'state', 'iss', 'error', 'error_description'];

export const isLoopback = (address: string): boolean => LOOPBACK.test(address);

/** Also as `localhost`, which only sandboxes can have on a live site. */
export const isOnTheirComputer = (address: string): boolean =>
	URL.canParse(address) && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(address).hostname);

/** As registered, character by character. Only on the person's own computer the port may differ. */
export function isRegistered(asked: string, registered: string[]): boolean {
	if (!URL.canParse(asked)) return false;
	const withoutPort = (address: string) =>
		address.replace(LOOPBACK, (start) => start.replace(/:\d{1,5}$/, ''));
	return registered.some(
		(one) =>
			one === asked ||
			(isLoopback(one) && isLoopback(asked) && withoutPort(one) === withoutPort(asked))
	);
}

/** What is wrong with an address of a website, or null. Checked when saved and when used. */
export function websiteProblem(
	address: string,
	config: ConfigService,
	use: 'redirect' | 'logout',
	/** What may be on the person's own computer: nothing, a program on it, or also a website. */
	own: 'nothing' | 'programs' | 'websites' = 'programs'
): string | null {
	const url = URL.canParse(address) ? new URL(address) : null;
	const say = (problem: string) => `${address.slice(0, 80)}: ${problem}`;
	if (!url || !/^[\x21-\x7e]+$/.test(address) || /[\\"'<>`]/.test(address)) {
		return say('this is not a full web address');
	}
	if (address.includes('#')) return say("it can't contain a #");
	if (url.username || url.password) return say("it can't contain a name or password");
	if (use === 'redirect') {
		if (TAKEN.some((name) => url.searchParams.has(name))) {
			return say(`it can't contain ${TAKEN.join(', ')}, which Slyng adds`);
		}
		if (own !== 'nothing' && isLoopback(address)) return null;
	}
	const testing = developing(config);
	const local = ['localhost', '127.0.0.1'].includes(url.hostname);
	// The site itself would write to the one for logouts, so that one can't be local.
	const trying = testing || (use === 'redirect' && own === 'websites');
	if (url.protocol !== 'https:' && !(trying && local && url.protocol === 'http:')) {
		return say('it has to start with https://');
	}
	if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(url.hostname)) return say("this domain can't be used");
	// People see the origin. It has to be what the browser makes of the address too.
	if (!/^(?:[/?]|$)/.test(address.slice(url.origin.length)) || !address.startsWith(url.origin)) {
		return say(`write it as ${url.origin}, then the path`);
	}
	// The apps are at `tauri://localhost`, which shares nothing with a website there.
	const same = (own: URL) =>
		testing || local
			? own.host === url.host && own.protocol.startsWith('http')
			: own.hostname === url.hostname;
	if (ownAddresses(config).some(same)) return say('this domain belongs to the site you are on');
	return null;
}
