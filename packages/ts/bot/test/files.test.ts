import { createServer, type AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { upload } from '../src/files';
import type { Rpc } from '../src/rpc';

it('gives up when storage takes a file and hangs up', async () => {
	const storage = createServer((socket) => {
		socket.on('error', () => {});
		let got = '';
		socket.on('data', (chunk) => {
			got += chunk;
			if (got.endsWith('hello')) socket.end();
		});
	});
	await new Promise<void>((done) => storage.listen(0, '127.0.0.1', done));
	const { port } = storage.address() as AddressInfo;
	const rpc = {
		call: async () => ({ uploadId: 'upload:1', signedUrl: `http://127.0.0.1:${port}/` })
	};
	const sent = upload(rpc as unknown as Rpc, { data: Buffer.from('hello'), name: 'a.txt' });
	await expect(sent).rejects.toMatchObject({ code: 'upload_failed' });
	storage.close();
});
