import { beforeAll, describe, expect, it } from 'vitest';
import { initCryptoWasm } from '../../../../packages/ts/idp-crypto/dist/index.mjs';
import published from '../static/vectors/key-trees.json';
import { makeVectors } from '../vectors/make';
import { jsonSchema, schemas } from '../vectors/schemas';
import { covers, verify, type Evidence } from '../vectors/verify';

beforeAll(() => initCryptoWasm());

describe('key tree test vectors', () => {
	it.each(published.cases.map((c) => [c.name, c] as const))(
		'%s',
		async (_, { evidence, expected }) => {
			expect(await verify(evidence as unknown as Evidence)).toEqual(expected);
		}
	);

	// `pnpm --filter @slyng/docs vectors` writes the file.
	it('are the ones on the site', async () => {
		await expect(`${JSON.stringify(makeVectors(), null, '\t')}\n`).toMatchFileSnapshot(
			'../static/vectors/key-trees.json'
		);
	});

	it('has schemas that fit them', async () => {
		await expect(`${JSON.stringify(jsonSchema(), null, '\t')}\n`).toMatchFileSnapshot(
			'../static/schemas/key-trees.json'
		);
		const wellFormed = published.cases.filter((c) => c.expected.reason !== 'bad_format');
		for (const { evidence } of wellFormed as unknown as { evidence: Evidence }[]) {
			schemas.Action.parse(evidence.action);
			evidence.grants.forEach((grant) => schemas.Grant.parse(grant));
			evidence.revocations.forEach((one) => schemas.Revocation.parse(one));
			if (evidence.receipt) schemas.Receipt.parse(evidence.receipt);
		}
	});

	it('matches abilities by whole parts', () => {
		expect(covers('messages.*', 'messages.send')).toBe(true);
		expect(covers('messages.*', 'messagesx.send')).toBe(false);
		expect(covers('messages.send', 'messages.*')).toBe(false);
		expect(covers('*', 'tree.publish')).toBe(false);
		expect(covers('tree.*', 'tree.publish')).toBe(false);
	});
});
