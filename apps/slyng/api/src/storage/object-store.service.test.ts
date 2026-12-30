import { describe, expect, it } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ObjectStoreService } from './object-store.service';

function store(env: Record<string, string>) {
	const config = { get: (key: string, fallback?: string) => env[key] ?? fallback };
	return new ObjectStoreService(config as unknown as ConfigService);
}

async function signPut(s: ObjectStoreService) {
	const command = new PutObjectCommand({ Bucket: s.bucket, Key: 'a/public/b.png' });
	return new URL(await getSignedUrl(s.publicClient, command, { expiresIn: 60 }));
}

const credentials = { S3_ACCESS_KEY_ID: 'id', S3_SECRET_ACCESS_KEY: 'secret', S3_BUCKET: 'slyng' };

describe('ObjectStoreService', () => {
	it('signs R2 uploads against the endpoint and serves files from the public domain', async () => {
		const s = store({
			...credentials,
			S3_PROVIDER: 'r2',
			S3_REGION: 'auto',
			S3_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
			S3_PUBLIC_URL: 'https://s3.example.com'
		});
		const url = await signPut(s);
		expect(url.origin + url.pathname).toBe(
			'https://account.r2.cloudflarestorage.com/slyng/a/public/b.png'
		);
		// A checksum here would be that of an empty body, and fail every upload.
		expect([...url.searchParams.keys()].join()).not.toMatch(/checksum/i);
		expect(s.buildUrl('a/public/b.png')).toBe('https://s3.example.com/a/public/b.png');
	});

	it('leaves the checksum out of SeaweedFS uploads as well', async () => {
		const url = await signPut(store({ ...credentials, S3_PROVIDER: 'seaweedfs' }));
		expect([...url.searchParams.keys()].join()).not.toMatch(/checksum/i);
	});

	it('leaves the R2 bucket alone at boot', async () => {
		const s = store({ ...credentials, S3_PROVIDER: 'r2', S3_ENDPOINT: 'http://127.0.0.1:1' });
		await expect(s.initialize()).resolves.toBeUndefined();
	});

	it('signs MinIO uploads against the public origin', async () => {
		const s = store({
			...credentials,
			S3_PROVIDER: 'minio',
			S3_ENDPOINT: 'http://minio:9000',
			S3_PUBLIC_URL: 'https://s3.example.com/slyng'
		});
		expect((await signPut(s)).origin).toBe('https://s3.example.com');
	});
});
