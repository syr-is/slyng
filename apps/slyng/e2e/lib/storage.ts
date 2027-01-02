import { createRequire } from 'node:module';
import { apiEnv } from './env';

/** The part of the API's own client that is used here. */
interface S3 {
	S3Client: new (options: object) => { send(command: object): Promise<unknown> };
	HeadObjectCommand: new (input: { Bucket: string; Key: string }) => object;
}
const require = createRequire(new URL('../../api/package.json', import.meta.url));

/** Whether the file of an address exists. Asked with the key: others get a 403 for private ones either way. */
export async function isStored(url: string): Promise<boolean> {
	const { HeadObjectCommand, S3Client } = require('@aws-sdk/client-s3') as S3;
	const client = new S3Client({
		endpoint: apiEnv.S3_ENDPOINT,
		region: apiEnv.S3_REGION,
		forcePathStyle: true,
		credentials: {
			accessKeyId: apiEnv.S3_ACCESS_KEY_ID,
			secretAccessKey: apiEnv.S3_SECRET_ACCESS_KEY
		}
	});
	const Key = decodeURIComponent(new URL(url).pathname.replace(`/${apiEnv.S3_BUCKET}/`, ''));
	try {
		await client.send(new HeadObjectCommand({ Bucket: apiEnv.S3_BUCKET, Key }));
		return true;
	} catch (error) {
		if ((error as Error).name === 'NotFound') return false;
		throw error;
	}
}
