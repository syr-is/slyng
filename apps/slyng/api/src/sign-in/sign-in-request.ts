import { HttpException } from '@nestjs/common';
import type { GrantIdentity } from '@slyng/types';
import type { OAuthErrorCode } from './oauth-error';

/** What a website asked for, once all of it is right. */
export interface SignInRequest {
	/** As the website wrote it: an older ID of the bot stays what it was. */
	client_id: string;
	redirect_uri: string;
	scope: 'openid' | 'openid slyng.server' | 'openid slyng.site';
	identity: GrantIdentity;
	state: string;
	nonce: string;
	code_challenge: string;
	prompt: 'none' | 'consent' | null;
}

const LONGEST = 8000;
/** Anything else a website adds is ignored, and doesn't go on to the page. */
const KNOWN = [
	'response_type',
	'response_mode',
	'client_id',
	'redirect_uri',
	'scope',
	'state',
	'nonce',
	'code_challenge',
	'code_challenge_method',
	'prompt'
];
/** They change who signs in or what is asked for. Ignoring them would mislead the website. */
const REFUSED = ['request', 'request_uri', 'registration', 'max_age', 'id_token_hint', 'claims'];

/** For the person: nothing may be sent to an address that might not belong to the website. */
export const showError = (message: string) => new HttpException(message, 400);

/** The website and its address. Everything after this can be told to the website itself. */
export function readWebsite(query: string): {
	params: URLSearchParams;
	client_id: string;
	redirect_uri: string;
} {
	if (query.length > LONGEST) throw showError('This link is too long.');
	const params = new URLSearchParams(query);
	const only = (name: string) => {
		const [value, ...more] = params.getAll(name);
		if (!value || more.length) {
			throw showError('This link is not complete. Go back to the website and try again.');
		}
		return value;
	};
	return { params, client_id: only('client_id'), redirect_uri: only('redirect_uri') };
}

/** The same address, with this added to its query. */
export function backTo(redirectUri: string, fields: Record<string, string | null>): string {
	const added = new URLSearchParams();
	for (const [name, value] of Object.entries(fields)) if (value !== null) added.set(name, value);
	return `${redirectUri}${redirectUri.includes('?') ? '&' : '?'}${added}`;
}

export const stateOf = (params: URLSearchParams): string | null => {
	const [state, ...more] = params.getAll('state');
	return state && !more.length && /^[\x20-\x7e]{1,1000}$/.test(state) ? state : null;
};

type Problem = [OAuthErrorCode, string];

/** Either the request, or why not. */
export function readRequest({
	params,
	client_id,
	redirect_uri
}: ReturnType<typeof readWebsite>): SignInRequest | Problem {
	const twice = KNOWN.find((name) => params.getAll(name).length > 1);
	if (twice) return ['invalid_request', `${twice} is there twice`];
	const unknown = REFUSED.find((name) => params.has(name));
	if (unknown) return ['invalid_request', `${unknown} is not supported`];

	const type = params.get('response_type');
	if (!type) return ['invalid_request', 'response_type is missing'];
	if (type !== 'code') return ['unsupported_response_type', 'response_type has to be code'];
	if ((params.get('response_mode') ?? 'query') !== 'query') {
		return ['invalid_request', 'response_mode has to be query'];
	}
	const state = stateOf(params);
	const nonce = params.get('nonce');
	if (!state || state.length < 16) return ['invalid_request', 'state needs at least 16 characters'];
	if (!nonce || !/^[\x20-\x7e]{16,1000}$/.test(nonce)) {
		return ['invalid_request', 'nonce needs at least 16 characters'];
	}
	const code_challenge = params.get('code_challenge');
	if (!code_challenge || !/^[\w-]{43}$/.test(code_challenge)) {
		return ['invalid_request', 'code_challenge is missing or malformed'];
	}
	if (params.get('code_challenge_method') !== 'S256') {
		return ['invalid_request', 'code_challenge_method has to be S256'];
	}

	const scopes = new Set((params.get('scope') ?? '').split(' ').filter(Boolean));
	if (!scopes.delete('openid')) return ['invalid_scope', 'openid is missing'];
	const [more, ...rest] = scopes;
	if (rest.length || (more && more !== 'slyng.server' && more !== 'slyng.site')) {
		return ['invalid_scope', 'Besides openid, ask for slyng.server or slyng.site, or neither'];
	}
	const prompt = params.get('prompt') || null;
	if (prompt !== null && prompt !== 'none' && prompt !== 'consent') {
		return ['invalid_request', 'prompt can only be none or consent'];
	}
	return {
		client_id,
		redirect_uri,
		state,
		nonce,
		code_challenge,
		prompt,
		...(more === 'slyng.server'
			? { scope: 'openid slyng.server', identity: 'server' }
			: more === 'slyng.site'
				? { scope: 'openid slyng.site', identity: 'site' }
				: { scope: 'openid', identity: 'private' })
	};
}

/** Where the person goes on, on this site. */
export function pagePath(params: URLSearchParams): string {
	const kept = new URLSearchParams(
		KNOWN.flatMap((name) => params.getAll(name).map((v) => [name, v]))
	);
	return `/sign-in?${kept}`;
}
