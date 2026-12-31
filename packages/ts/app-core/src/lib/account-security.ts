import type {
	AccountDeletion,
	AccountDeletionCheck,
	AccountRecover,
	AccountSecurity,
	IdentityUpgradeOffer,
	LocalAuthResponse,
	LocalLoginRequest,
	PasswordChange,
	RecoveryCode
} from '@slyng/types';
import { idpJson } from './idp-fetch.js';
import { withSecondFactor } from './second-factor.svelte';

export const getSecurity = () => idpJson<AccountSecurity>('/account/security');

const post = <T>(path: string, body: unknown) =>
	idpJson<T>(path, { method: 'POST', body: JSON.stringify(body) });

/** Post, asking for the second factor if the account has one. */
const guarded = <T>(path: string, body: object) =>
	withSecondFactor((proof) => post<T>(path, { ...body, ...proof }));

export const signIn = (input: LocalLoginRequest) =>
	guarded<LocalAuthResponse>('/auth/local/login', input);

export const changePassword = (input: PasswordChange) =>
	guarded<{ success: boolean }>('/account/password', input);

export const createRecoveryCode = (password: string) =>
	guarded<RecoveryCode>('/account/recovery-code', { password });

/** Signs in as well: exchange the returned bridge like any other sign-in. */
export const recoverAccount = (input: AccountRecover) =>
	guarded<LocalAuthResponse>('/auth/local/recover', input);

/** Is a new ID waiting for this account? */
export const newIdOffered = () =>
	idpJson<{ data: IdentityUpgradeOffer }>('/identity/upgrade').then(({ data }) => data.offered);

/** The app hears of the new ID like everybody else's, and goes on with it. */
export const getNewId = (password: string) =>
	guarded<{ status: string }>('/identity/upgrade', { password });

export const checkDeletion = () => idpJson<AccountDeletionCheck>('/account/deletion');

export const deleteAccount = (input: AccountDeletion) =>
	guarded<{ success: boolean }>('/account/deletion', input);
