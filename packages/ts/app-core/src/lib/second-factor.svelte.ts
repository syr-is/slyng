import {
	browserSupportsWebAuthn,
	startAuthentication,
	startRegistration,
	type PublicKeyCredentialCreationOptionsJSON,
	type PublicKeyCredentialRequestOptionsJSON
} from '@simplewebauthn/browser';
import {
	SecondFactorRequiredSchema,
	type BackupCodes,
	type SecondFactorProof,
	type SecondFactorRequired,
	type TotpSetup
} from '@slyng/types';
import { isSameOrigin } from './host.js';
import { idpJson, RequestError } from './idp-fetch.js';

interface Question extends SecondFactorRequired {
	/** Null means they backed out. */
	answer: (proof: SecondFactorProof | null) => void;
}

let question = $state.raw<Question | null>(null);

/** What `<SecondFactorDialog>` should be asking right now. */
export const getSecondFactorQuestion = () => question;

/**
 * Passkeys belong to a web address. The desktop and phone apps run from one of
 * their own, so a passkey made on the website can't be used there.
 */
export const passkeysWork = () => isSameOrigin() && browserSupportsWebAuthn();

/** Thrown when someone closes the question instead of answering it. */
export class SecondFactorCancelled extends Error {
	constructor() {
		super('Cancelled');
		this.name = 'SecondFactorCancelled';
	}
}

/**
 * Run a request that may want a second factor. If the server asks for one, so
 * does the app, and the request is sent again with the answer.
 */
export async function withSecondFactor<T>(
	send: (proof: { second_factor?: SecondFactorProof }) => Promise<T>
): Promise<T> {
	let proof: { second_factor?: SecondFactorProof } = {};
	try {
		for (;;) {
			try {
				return await send(proof);
			} catch (err) {
				const asked = SecondFactorRequiredSchema.safeParse(
					err instanceof RequestError ? err.body : null
				);
				if (!asked.success) throw err;
				const second_factor = await new Promise<SecondFactorProof | null>((answer) => {
					question = { ...asked.data, answer };
				});
				if (!second_factor) throw new SecondFactorCancelled();
				proof = { second_factor };
			}
		}
	} finally {
		question = null;
	}
}

export async function answerWithPasskey(options: object): Promise<SecondFactorProof> {
	const response = await startAuthentication({
		optionsJSON: options as PublicKeyCredentialRequestOptionsJSON
	});
	return { method: 'passkey', response: { ...response } };
}

const path = '/account/second-factor';
const post = <T>(to: string, body: unknown) =>
	idpJson<T>(`${path}${to}`, { method: 'POST', body: JSON.stringify(body) });

export const startTotp = (password: string) =>
	withSecondFactor((proof) => post<TotpSetup>('/totp', { password, ...proof }));

export const confirmTotp = (code: string) => post<BackupCodes>('/totp/confirm', { code });

export async function addPasskey(password: string, name: string): Promise<BackupCodes> {
	const optionsJSON = await withSecondFactor((proof) =>
		post<PublicKeyCredentialCreationOptionsJSON>('/passkey/options', { password, ...proof })
	);
	return post<BackupCodes>('/passkey', {
		name,
		response: await startRegistration({ optionsJSON })
	});
}

export const newBackupCodes = (password: string) =>
	withSecondFactor((proof) => post<BackupCodes>('/backup-codes', { password, ...proof }));

export const removeSecondFactor = (id: string, password: string) =>
	withSecondFactor((proof) =>
		post<{ success: boolean }>(`/${encodeURIComponent(id)}/remove`, { password, ...proof })
	);
