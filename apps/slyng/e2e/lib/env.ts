export const WEB_PORT = 5274;
export const API_PORT = 5275;
export const WEB_URL = `http://localhost:${WEB_PORT}`;
export const API_URL = `http://localhost:${API_PORT}`;

/** Test-only values. They match `infra/` and never leave this machine. */
export const apiEnv: Record<string, string> = {
	NODE_ENV: 'development',
	SLYNG_API_PORT: String(API_PORT),
	SLYNG_RATE_LIMIT: 'off',
	SLYNG_REGISTRATION_MODE: 'open',
	SURREALDB_URL: 'ws://localhost:8120/rpc',
	SURREALDB_USER: 'root',
	SURREALDB_PASS: 'slyng-e2e',
	SURREALDB_NAMESPACE: 'slyng',
	SURREALDB_DATABASE: 'e2e',
	S3_PROVIDER: 'seaweedfs',
	S3_ENDPOINT: 'http://localhost:8353',
	S3_BUCKET: 'slyng',
	S3_REGION: 'us-east-1',
	S3_ACCESS_KEY_ID: 'slyng-e2e-key',
	S3_SECRET_ACCESS_KEY: 'slyng-e2e-secret',
	S3_PUBLIC_URL: 'http://localhost:8353/slyng',
	S3_CORS_ORIGINS: WEB_URL,
	PUBLIC_URL: WEB_URL,
	PROXY_ALLOW_PRIVATE_IPS: 'true',
	LIVEKIT_URL: 'ws://localhost:7890',
	LIVEKIT_PUBLIC_URL: 'ws://localhost:7890',
	LIVEKIT_API_KEY: 'e2ekey',
	LIVEKIT_API_SECRET: 'slyng-e2e-livekit-secret-0000000000',
	PLATFORM_DELEGATE_SECRET: 'slyng-e2e-delegate-secret-000000000000',
	SLYNG_JWT_SECRET: 'slyng-e2e-jwt-secret-00000000000000000'
};
