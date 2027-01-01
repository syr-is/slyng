import type { GrantIdentity } from '@slyng/types';

/** What the other side learns about someone, in the words that people see. */
export function identityText(
	identity: GrantIdentity,
	kind: 'bot' | 'website',
	server?: string | null
): string {
	const it = kind === 'website' ? 'The website' : 'The bot';
	if (identity === 'private') {
		return `${it} doesn't learn who you are, only that you are the same person each time.`;
	}
	if (identity === 'server') {
		return `${it} sees your profile and your roles in ${server ?? 'one server that you pick'}.`;
	}
	return `${it} sees your ID, your profile and what you do on this site.`;
}
