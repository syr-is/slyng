import { Injectable, Logger } from '@nestjs/common';
import type { GenesisRecord, MovedStatement } from '@slyng/types';
import type { RecordId } from 'surrealdb';
import { describeError } from '../common/describe-error';
import { DbService } from '../db/db.service';
import type { DelegatedKeyRow, IdentityRow } from './idp.repository';
import { COLUMNS, OWNED, SHORT_LIVED } from './where-ids-are';

export interface Upgrade {
	from: string;
	to: string;
	genesis: GenesisRecord;
	/** Missing for a bot, whose key is gone. */
	moved: MovedStatement | null;
	/** Signs people in here, and everyone who still is keeps their session with it. */
	delegation: { id: RecordId; row: Partial<DelegatedKeyRow>; token: string } | null;
	/** The locked seed this was worked out from. */
	was: string | undefined;
}

/** The rows of one person in a table of `OWNED`: `$from!` sorts right after `$from`. */
const owned = (table: string) =>
	`type::thing('${table}', { created_by: $from, id: '' }..{ created_by: $from + '!', id: '' })`;

const swap = (column: string) => `IF ${column} = $from { $to } ELSE { ${column} }`;

/**
 * Puts the new ID where the older one is. Each statement can run again and
 * finds nothing then, so the same list also catches what was written late.
 */
const REWRITE: string[] = [
	...Object.entries(SHORT_LIVED).map(
		([table, column]) => `DELETE ${table} WHERE ${column} = $from`
	),
	`DELETE kv WHERE value.did = $from OR string::ends_with(<string>record::id(id), ':' + $from)`,
	// A grant names both IDs, so none of them fits anymore. Bots ask again.
	`UPDATE key_grant SET ended_at = time::now(), end_reason = 'moved'
	 WHERE (did = $from OR bot_did = $from) AND ended_at IS NONE RETURN NONE`,
	`DELETE connection WHERE needs_grant = true AND (did = $from OR bot_did = $from)`,
	// Dashboards that are open.
	`UPDATE kv SET value.bot_did = $to WHERE value.bot_did = $from RETURN NONE`,
	...OWNED.flatMap((table) => [
		`INSERT IGNORE INTO ${table} (
			SELECT *, type::thing('${table}', { created_by: $to, id: id.id }) AS id FROM ${owned(table)}
		 ) RETURN NONE`,
		`DELETE ${owned(table)}`
	]),
	...Object.entries(COLUMNS).map(
		([table, columns]) =>
			`UPDATE ${table} SET ${columns.map((c) => `${c} = ${swap(c)}`).join(', ')}
			 WHERE ${columns.map((c) => `${c} = $from`).join(' OR ')} RETURN NONE`
	),
	`UPDATE bot SET website_secrets[WHERE made_by = $from].made_by = $to
	 WHERE website_secrets.made_by CONTAINS $from RETURN NONE`,
	`UPDATE message SET mentions = array::union(array::complement(mentions, [$from]), [$to])
	 WHERE mentions CONTAINS $from RETURN NONE`,
	`UPDATE comment SET ancestor_chain = string::split(string::replace(array::join(ancestor_chain, ' '), $from, $to), ' ')
	 WHERE string::contains(array::join(ancestor_chain ?? [], ' '), $from) RETURN NONE`,
	// Both people of a conversation, in order, so that the pair is unique.
	`UPDATE channel SET dm_pair = array::join(array::sort(
		string::split(string::replace(dm_pair, $from, $to), ' ')), ' ')
	 WHERE string::contains(dm_pair ?? '', $from) RETURN NONE`,
	// Approvals name the older ID. They stay, so that old posts can be checked.
	`UPDATE delegated_key SET revoked_at = time::now() WHERE did = $from AND revoked_at IS NONE RETURN NONE`,
	`FOR $f IN (SELECT * FROM friendship WHERE user_a_id = $from OR user_b_id = $from) {
		LET $pair = array::sort([$to, IF $f.user_a_id = $from { $f.user_b_id } ELSE { $f.user_a_id }]);
		UPDATE $f.id SET user_a_id = $pair[0], user_b_id = $pair[1], requested_by = ${swap('requested_by')} RETURN NONE;
	 }`
];

@Injectable()
export class IdentityUpgradeRepository {
	private readonly logger = new Logger(IdentityUpgradeRepository.name);

	constructor(private readonly db: DbService) {}

	/** All of it or nothing. */
	async upgrade({ delegation, ...upgrade }: Upgrade): Promise<void> {
		const sql = `
			BEGIN TRANSACTION;
			IF array::len((SELECT id FROM transfer WHERE active = $from AND status IN ['queued', 'working'])) > 0 {
				THROW 'an export or import is running'
			};
			LET $changed = (UPDATE identity SET did = $to, public_key = $genesis.root, genesis = $genesis
				WHERE did = $from AND aegis_ct = $was RETURN AFTER);
			IF array::len($changed) != 1 { THROW 'the account changed meanwhile' };
			-- Said and signed by the older ID. The next change of the profile signs it again.
			UPDATE profile SET content_signature = NONE, signed_payload_json = NONE,
				signing_device_public_key = NONE, updated_at = time::now()
			 WHERE account_id = $changed[0].account_id RETURN NONE;
			${REWRITE.join(';\n')};
			UPDATE user SET root_history = NONE WHERE did = $to RETURN NONE;
			DELETE outbox WHERE actor_did = $to AND status NOT IN ['completed', 'cancelled'];
			${
				delegation
					? `CREATE $key CONTENT $approval RETURN NONE;
						UPDATE user SET delegate_public_key = $approval.public_key WHERE did = $to RETURN NONE;
						UPDATE platform_session SET platform_token = $issued,
							delegate_public_key = $approval.public_key WHERE did = $to RETURN NONE;`
					: ''
			}
			CREATE identity_alias SET did = $from, to = $to, statement = $moved, created_at = time::now() RETURN NONE;
			COMMIT TRANSACTION;`;
		const results = await this.db.getDb().queryRaw(sql, {
			...upgrade,
			...(delegation && {
				key: delegation.id,
				approval: delegation.row,
				issued: delegation.token
			})
		});
		const errors = results.flatMap((r) => (r.status === 'ERR' ? [String(r.result)] : []));
		if (!errors.length) return;
		// Every other statement only says that it wasn't executed.
		throw new Error(errors.find((e) => !e.includes('not executed')) ?? errors[0]);
	}

	/**
	 * What was written under the older ID while it was changing: a message on its
	 * way, someone just leaving a call. If the new ID has a row of its own by
	 * then, that one counts.
	 */
	async sweep(from: string, to: string): Promise<void> {
		for (const statement of REWRITE) {
			await this.db
				.getDb()
				.query(statement, { from, to })
				.catch(async (err) => {
					const table = /^UPDATE (\w+)/.exec(statement)?.[1];
					const columns = table && COLUMNS[table];
					if (!columns) return this.logger.warn(`Late rows left: ${describeError(err)}`);
					await this.sweepOneByOne(table, columns, from, to);
				});
		}
	}

	private async sweepOneByOne(
		table: string,
		columns: string[],
		from: string,
		to: string
	): Promise<void> {
		const db = this.db.getDb();
		const [ids] = await db.query<[RecordId[]]>(
			`SELECT VALUE id FROM type::table($table) WHERE ${columns.map((c) => `${c} = $from`).join(' OR ')}`,
			{ table, from }
		);
		for (const id of ids) {
			const set = columns.map((c) => `${c} = ${swap(c)}`).join(', ');
			await db
				.query(`UPDATE $id SET ${set} RETURN NONE`, { id, from, to })
				.catch((err) => {
					if (!describeError(err).includes('already contains')) throw err;
					return db.query('DELETE $id', { id });
				})
				.catch((err) => this.logger.warn(`A late row left: ${describeError(err)}`));
		}
	}

	/** Bots whose ID is still an older one. */
	async findBots(): Promise<IdentityRow[]> {
		const [rows] = await this.db
			.getDb()
			.query<
				[IdentityRow[]]
			>(`SELECT * FROM identity WHERE genesis IS NONE AND did IN (SELECT VALUE did FROM bot)`);
		return rows;
	}

	async count(): Promise<{ moved: number; can_move: number; cannot_move: number }> {
		const [moved, older, stuck] = await this.db.getDb().query<number[]>(
			`RETURN array::len(SELECT VALUE id FROM identity_alias);
			 RETURN array::len(SELECT VALUE id FROM identity WHERE genesis IS NONE);
			 RETURN array::len(SELECT VALUE id FROM identity WHERE genesis IS NONE AND aegis_ct IS NONE
				AND did NOT IN (SELECT VALUE did FROM bot));`
		);
		return { moved, can_move: older - stuck, cannot_move: stuck };
	}
}
