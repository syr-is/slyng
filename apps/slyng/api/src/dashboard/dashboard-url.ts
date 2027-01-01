import type { ConfigService } from '@nestjs/config';

/** Every place that belongs to this site, or that its pages are allowed to load from. */
export function ownAddresses(config: ConfigService): URL[] {
	const listed = [
		config.get<string>('PUBLIC_URL', 'http://localhost:5174'),
		config.get<string>('S3_PUBLIC_URL'),
		config.get<string>('LIVEKIT_PUBLIC_URL'),
		...(config.get<string>('SLYNG_ALLOWED_ORIGINS') ?? '').split(',')
	];
	return listed.flatMap((address) => {
		const url = address?.trim();
		return url && URL.canParse(url) ? [new URL(url)] : [];
	});
}

/** Needs both, so a live site that forgot NODE_ENV doesn't get it. */
export const developing = (config: ConfigService): boolean =>
	config.get('NODE_ENV', 'development') !== 'production' &&
	new URL(config.get<string>('PUBLIC_URL', 'http://localhost:5174')).protocol === 'http:';

/**
 * What is wrong with the address of a dashboard, or null. Checked when it is
 * saved and again when it opens, since the site's own addresses can change.
 */
export function dashboardProblem(
	address: string,
	config: ConfigService,
	/** One can also be on its maker's own computer. */
	isSandbox = false
): string | null {
	const url = URL.canParse(address) ? new URL(address) : null;
	if (!url) return 'Enter a web address, starting with https://';
	const testing = developing(config);
	const local = ['localhost', '127.0.0.1'].includes(url.hostname);
	if (url.protocol !== 'https:' && !((testing || isSandbox) && local && url.protocol === 'http:')) {
		return 'The address has to start with https://';
	}
	if (url.username || url.password) return "The address can't contain a name or password";
	// The origin goes into a header, where `*` and `;` mean something. URL allows them.
	if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(url.hostname)) {
		return "This domain can't be used";
	}
	// Browsers share cookies between the ports of a host, so another port isn't
	// enough. On a developer's own computer it has to be. The apps are at `tauri://localhost`,
	// which shares nothing with a website there.
	const same = (own: URL) =>
		testing || local
			? own.host === url.host && own.protocol.startsWith('http')
			: own.hostname === url.hostname;
	if (ownAddresses(config).some(same)) {
		return "A dashboard needs a domain of its own. This one belongs to the site you're on.";
	}
	return null;
}
