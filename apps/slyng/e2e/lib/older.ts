import { request, signUp, type Person } from './people';
import { Person as Someone } from './people';
import { sql } from './server';
import { API_URL, apiEnv, OTHER_API_URL, otherApiEnv } from './env';

/** Sign in with the password, as the login page does. */
export async function signIn(
	username: string,
	password: string,
	second_factor?: object,
	api = API_URL
) {
	const path = '/auth/local/login';
	const login = await request('POST', path, { username, password, second_factor }, undefined, api);
	if (login.status >= 300) throw new Error(`sign-in failed: ${JSON.stringify(login.body)}`);
	const { bridge, did } = login.body;
	const { body } = await request('POST', '/auth/exchange', { code: bridge }, undefined, api);
	return { did: did as string, token: body.session as string };
}

/**
 * Someone from before the new IDs. Accounts can't be made that way anymore, so
 * this takes a fresh one back: the ID is its first key again, and signing in
 * makes the rest.
 */
export async function signUpBefore(name: string, api = API_URL): Promise<Person> {
	const env = api === OTHER_API_URL ? otherApiEnv : apiEnv;
	const { username, password, did } = await signUp(name, api);
	const now = JSON.stringify(did);
	const [[identity]] = await sql(`SELECT genesis FROM identity WHERE did = ${now}`, env);
	const before = `did:syr:${identity.genesis.root}`;
	const back = `
		UPDATE identity SET did = '${before}', genesis = NONE WHERE did = ${now};
		UPDATE local_account SET did = '${before}' WHERE did = ${now};
		DELETE user, platform_session, delegated_key, idp_audit_log, device_log
			WHERE did = ${now} OR actor_did = ${now};
	`;
	await sql(back, env);
	const signedIn = await signIn(username, password, undefined, api);
	if (signedIn.did !== before) throw new Error('should still have the older ID');
	return new Someone(name, username, password, before, signedIn.token);
}

export async function makeAdmin(who: Person): Promise<Person> {
	await sql(`UPDATE local_account SET role = 'ADMIN' WHERE did = '${who.did}'`);
	return who;
}

export const allowMoves = (admin: Person, mode: 'off' | 'admins' | 'everyone') =>
	admin.ok('PATCH', '/instance/identities', { mode, backup_confirmed: true });

/** Get the new ID, and go on as that person. */
export async function move(who: Person, second_factor?: object): Promise<Person> {
	const { password } = who;
	const { data } = await who.ok('POST', '/identity/upgrade', { password, second_factor });
	return new Someone(who.name, who.username, password, data.did, who.token);
}
