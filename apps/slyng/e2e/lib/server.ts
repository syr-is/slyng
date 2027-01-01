import { apiEnv } from './env';

/** Ask the test database directly, for things no API should tell you. */
export async function sql<T = any>(query: string, env = apiEnv): Promise<T[]> {
	const auth = Buffer.from(`${apiEnv.SURREALDB_USER}:${apiEnv.SURREALDB_PASS}`).toString('base64');
	const res = await fetch(`${apiEnv.SURREALDB_URL.replace('ws', 'http').replace('/rpc', '/sql')}`, {
		method: 'POST',
		headers: {
			accept: 'application/json',
			authorization: `Basic ${auth}`,
			'surreal-ns': apiEnv.SURREALDB_NAMESPACE,
			'surreal-db': env.SURREALDB_DATABASE
		},
		body: query
	});
	const results = (await res.json()) as { status: string; result: T }[];
	const failed = results.find((r) => r.status !== 'OK');
	if (failed) throw new Error(`${query}: ${JSON.stringify(failed.result)}`);
	return results.map((r) => r.result);
}
