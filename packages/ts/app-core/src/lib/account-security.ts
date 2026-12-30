import type {
	AccountRecover,
	AccountSecurity,
	LocalAuthResponse,
	PasswordChange,
	RecoveryCode
} from '@slyng/types';
import { idpJson } from './idp-fetch.js';

export const getSecurity = () => idpJson<AccountSecurity>('/account/security');

const post = <T>(path: string, body: unknown) =>
	idpJson<T>(path, { method: 'POST', body: JSON.stringify(body) });

export const changePassword = (input: PasswordChange) =>
	post<{ success: boolean }>('/account/password', input);

export const createRecoveryCode = (password: string) =>
	post<RecoveryCode>('/account/recovery-code', { password });

/** Signs in as well: exchange the returned bridge like any other sign-in. */
export const recoverAccount = (input: AccountRecover) =>
	post<LocalAuthResponse>('/auth/local/recover', input);
