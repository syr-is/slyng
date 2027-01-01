import type { SignatureInfo, SignatureKey } from '@slyng/types';

export interface Names {
	/** Who it was done for. */
	person: string;
	bot: string;
	/** The site's address, such as `chat.example`. */
	site: string;
	/** The person is the one who is looking. */
	mine: boolean;
}

export const NOT_SIGNED =
	"Not signed. That's normal for older messages, and for some that bots and apps send.";

const day = (at: string) => new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' });

/** One sentence for people who never heard of keys. */
export function summary(signature: SignatureInfo, names: Names): string {
	const { result, signed_by, bot_did, did } = signature;
	if (result === 'invalid') {
		return "This signature isn't valid, so it doesn't show who did this.";
	}
	const forSomeone = signed_by === 'bot' && bot_did !== did;
	const who = by(signature, names, forSomeone);
	if (result === 'revoked') {
		return `${who}, but that key had been ended by then. Don't rely on it.`;
	}
	if (result === 'verified_up_to') return `${who}. ${names.site} says that the key is theirs.`;
	const allowed = forSomeone ? `${who}, and allowed to at that time.` : `${who}.`;
	return result === 'expired' ? `${allowed} The permission has run out since.` : allowed;
}

function by({ signed_by }: SignatureInfo, names: Names, forSomeone: boolean): string {
	const { person, bot, site, mine } = names;
	if (signed_by === 'site') return `Signed by ${site} for ${mine ? 'you' : person}`;
	if (signed_by === 'device') {
		return mine ? 'Signed by you, on your own device' : `Signed by ${person}, on their own device`;
	}
	return forSomeone ? `Signed by ${bot} for ${mine ? 'you' : person}` : `Signed by ${bot} itself`;
}

/** What the key is called, and who has it. */
export function describeKey(key: SignatureKey, names: Names): { title: string; holder: string } {
	const { person, bot, site, mine } = names;
	switch (key.holder) {
		case 'person':
			return { title: 'Root key', holder: mine ? 'You' : person };
		case 'site':
			return { title: `Key for ${site}`, holder: site };
		case 'bot':
			return { title: `${bot}'s key`, holder: `${bot} (bot)` };
		case 'device':
			return {
				title: 'Device key',
				holder: key.name ?? (mine ? 'One of your devices' : `A device of ${person}`)
			};
	}
}

export function describeState(
	{ state, until }: SignatureKey,
	signature: SignatureInfo,
	names: Names
): string {
	const when = until ? ` on ${day(until)}` : '';
	switch (state) {
		case 'good':
			return signature.result === 'verified_up_to' ? `Known to ${names.site}` : 'Verified';
		case 'ended_since':
			return `Ended${when}, after this`;
		case 'ran_out_since':
			return `Ran out${when}, after this`;
		case 'ended_before':
			return `Ended${when}`;
		case 'invalid':
			return 'Not valid';
		case 'not_checked':
			return 'Not checked';
	}
}
