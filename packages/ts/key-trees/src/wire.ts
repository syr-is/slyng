import { canonicalize, fromBase64Url, toBase64Url, utf8 } from './encoding.js';
import type { SignedCall } from './signing.js';

/** Over HTTP. gRPC has the same text, not as base64url, in `ACTION_METADATA`. */
export const ACTION_HEADER = 'Syr-Action';
export const ACTION_METADATA = 'slyng-action-bin';
/** More than any action needs, and less than servers take in a header. */
const MAX_LENGTH = 6000;

export const callToText = (call: SignedCall) => canonicalize(call);
export const callToHeader = (call: SignedCall) => toBase64Url(utf8(callToText(call)));

/** What was sent, which still has to be checked. Null if it isn't JSON. */
export function callFromText(text: string): unknown {
	if (text.length > MAX_LENGTH) return null;
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}
export function callFromHeader(header: string): unknown {
	if (header.length > MAX_LENGTH * 2) return null;
	try {
		return callFromText(new TextDecoder('utf-8', { fatal: true }).decode(fromBase64Url(header)));
	} catch {
		return null;
	}
}
