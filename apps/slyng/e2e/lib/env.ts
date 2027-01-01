/** Several copies of the repository can test at once: `E2E_SHIFT=1` moves every port by 100. */
const shift = Number(process.env.E2E_SHIFT ?? 0) * 100;
export const WEB_PORT = 5274 + shift;
export const API_PORT = 5275 + shift;
export const WEB_URL = `http://localhost:${WEB_PORT}`;
/** A second server, for moving an account from one to the other. */
export const OTHER_WEB_PORT = 5276 + shift;
export const OTHER_API_PORT = 5277 + shift;
export const OTHER_WEB_URL = `http://localhost:${OTHER_WEB_PORT}`;
export const OTHER_API_URL = `http://localhost:${OTHER_API_PORT}`;
export const API_URL = `http://localhost:${API_PORT}`;
/** Where each server's own slyng-worker calls in. */
const WORKER_PORT = 5278 + shift;
const OTHER_WORKER_PORT = 5279 + shift;
/** Where bots connect over gRPC. */
export const BOT_PORT = 5280 + shift;
const OTHER_BOT_PORT = 5281 + shift;

/** What bots on Node do their calls with: `BOT_MEDIA=native` is `@slyng/bot-media`. */
export const BOT_MEDIA = process.env.BOT_MEDIA === 'native' ? 'native' : 'typescript';

/** Test-only values. They match `infra/` and never leave this machine. */
export const apiEnv: Record<string, string> = {
	NODE_ENV: 'development',
	SLYNG_API_PORT: String(API_PORT),
	WORKER_GRPC_PORT: String(WORKER_PORT),
	BOT_GRPC_PORT: String(BOT_PORT),
	// Few enough to get there in a test.
	BOT_MAX_CALLS: '4',
	API_GRPC_URL: `http://localhost:${WORKER_PORT}`,
	SLYNG_RATE_LIMIT: 'off',
	SLYNG_REGISTRATION_MODE: 'open',
	SURREALDB_URL: `ws://localhost:${8120 + shift}/rpc`,
	SURREALDB_USER: 'root',
	SURREALDB_PASS: 'slyng-e2e',
	SURREALDB_NAMESPACE: 'slyng',
	SURREALDB_DATABASE: 'e2e',
	S3_PROVIDER: 'seaweedfs',
	S3_ENDPOINT: `http://localhost:${8353 + shift}`,
	S3_BUCKET: 'slyng',
	S3_REGION: 'us-east-1',
	S3_ACCESS_KEY_ID: 'slyng-e2e-key',
	S3_SECRET_ACCESS_KEY: 'slyng-e2e-secret',
	S3_PUBLIC_URL: `http://localhost:${8353 + shift}/slyng`,
	S3_CORS_ORIGINS: WEB_URL,
	PUBLIC_URL: WEB_URL,
	PROXY_ALLOW_PRIVATE_IPS: 'true',
	LIVEKIT_URL: `ws://localhost:${7890 + shift}`,
	LIVEKIT_PUBLIC_URL: `ws://localhost:${7890 + shift}`,
	LIVEKIT_API_KEY: 'e2ekey',
	LIVEKIT_API_SECRET: 'slyng-e2e-livekit-secret-0000000000',
	PLATFORM_DELEGATE_SECRET: 'slyng-e2e-delegate-secret-000000000000',
	SLYNG_JWT_SECRET: 'slyng-e2e-jwt-secret-00000000000000000'
};

export const otherApiEnv: Record<string, string> = {
	...apiEnv,
	SLYNG_API_PORT: String(OTHER_API_PORT),
	WORKER_GRPC_PORT: String(OTHER_WORKER_PORT),
	BOT_GRPC_PORT: String(OTHER_BOT_PORT),
	API_GRPC_URL: `http://localhost:${OTHER_WORKER_PORT}`,
	SURREALDB_DATABASE: 'e2e_other',
	S3_BUCKET: 'slyng-other',
	S3_PUBLIC_URL: `http://localhost:${8353 + shift}/slyng-other`,
	S3_CORS_ORIGINS: OTHER_WEB_URL,
	PUBLIC_URL: OTHER_WEB_URL
};
