import { expect, it, vi } from 'vitest';
import { DbService } from '../db/db.service';
import { COLUMNS, KEPT, OWNED, SHORT_LIVED, SPECIAL, WITHOUT } from './where-ids-are';

it('knows every table, so that moving an account forgets none', async () => {
	const query = vi.fn(async (_sql: string) => []);
	const service = Object.assign(Object.create(DbService.prototype), {
		db: { query },
		logger: { log: () => {} }
	});
	await service.initializeSchema();
	const schema = query.mock.calls.map(([sql]) => sql).join('\n');
	const tables = [
		...schema.matchAll(/(?:DEFINE TABLE IF NOT EXISTS|ON TABLE) (\w+)/g)
	].map((m) => m[1]);
	const known = [
		...Object.keys(COLUMNS),
		...OWNED,
		...Object.keys(SHORT_LIVED),
		...SPECIAL,
		...Object.keys(KEPT),
		...WITHOUT
	];
	expect(tables.length).toBeGreaterThan(40);
	expect(tables.filter((table) => !known.includes(table))).toEqual([]);
	expect(known.filter((table) => !tables.includes(table))).toEqual([]);
});
