import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { BOT_ROLES, type BotRole } from '@slyng/types';
import { RecordId } from 'surrealdb';
import { describe, expect, it, vi } from 'vitest';
import { AppModule } from '../app.module';
import { BotAccessGuard } from './bot-access.guard';
import { BotAccessService } from './bot-access.service';
import { BOT_ROUTE, TEAM_ROUTE } from './bot-route.decorator';

/* eslint-disable @typescript-eslint/no-explicit-any */

interface Route {
	name: string;
	handler: (...args: unknown[]) => unknown;
	controller: new (...args: unknown[]) => unknown;
}

/** Every route of the whole API, as Nest would register it. */
function allRoutes(): Route[] {
	const seen = new Set<unknown>();
	const controllers = new Set<any>();
	const visit = (module: any) => {
		const at = module?.forwardRef ? module.forwardRef() : module;
		if (!at || seen.has(at)) return;
		seen.add(at);
		const own = (key: string) => [
			...(at[key] ?? []),
			...(Reflect.getMetadata(key, at.module ?? at) ?? [])
		];
		own(MODULE_METADATA.CONTROLLERS).forEach((controller) => controllers.add(controller));
		own(MODULE_METADATA.IMPORTS).forEach(visit);
	};
	visit(AppModule);
	return [...controllers].flatMap((controller) =>
		Object.getOwnPropertyNames(controller.prototype).flatMap((key) => {
			const handler = controller.prototype[key];
			const verb = typeof handler === 'function' && Reflect.getMetadata(METHOD_METADATA, handler);
			if (verb === undefined || verb === false) return [];
			const paths = [controller, handler].map((at) => Reflect.getMetadata(PATH_METADATA, at));
			const path = paths.flat().join('/').split('/').filter(Boolean).join('/');
			return [{ name: `${RequestMethod[verb]} ${path}`, handler, controller }];
		})
	);
}

const TEAM = new RecordId('bot_team', 'us');
const LIVE = 'did:syr:live';
const TRIAL = 'did:syr:trial';
const bots = [
	{ id: new RecordId('bot', 'live'), did: LIVE, owner_id: null, team_id: TEAM },
	{ id: new RecordId('bot', 'trial'), did: TRIAL, production_did: LIVE },
	{ id: new RecordId('bot', 'own'), did: 'did:syr:own', owner_id: 'did:syr:solo' }
];
const members: any[] = BOT_ROLES.map((role) => ({
	team_id: TEAM,
	user_id: `did:syr:${role}`,
	role,
	bots: null,
	state: 'member'
}));
members.push(
	{ ...members[2], user_id: 'did:syr:elsewhere', bots: [new RecordId('bot', 'other')] },
	{ ...members[3], user_id: 'did:syr:invited', state: 'invited' }
);
const finds = (rows: any[]) => ({
	findOne: async (filters: any) =>
		rows.find((row) => Object.entries(filters).every(([k, v]) => String(row[k]) === String(v))) ??
		null,
	findMany: async () => rows
});
const access = new BotAccessService(
	finds(bots) as any,
	finds(members) as any,
	finds([{ bot_did: TRIAL, user_id: 'did:syr:tester', state: 'accepted' }]) as any
);
const check = vi.fn();
const guard = new BotAccessGuard(new Reflector(), access, { check } as any);

const visit = (route: Route, user: object, params: object) =>
	guard
		.canActivate({
			getType: () => 'http',
			getHandler: () => route.handler,
			getClass: () => route.controller,
			switchToHttp: () => ({ getRequest: () => ({ user, params, body: {} }) })
		} as any)
		.then(
			() => 'yes',
			(err) => err.getStatus()
		);
const person = (name: string) => ({ did: `did:syr:${name}` });

const routes = allRoutes();
const isManaged = ({ name }: Route) => / (bots\/:did|bot-teams\/:teamId)(\/|$)/.test(name);

/** Reached by other people than those who make the bot, and checked in their own way. */
const OPEN = ['GET bots/:did/install', 'POST bots/:did/listing', 'DELETE bots/:did/listing'];

/**
 * The least role for each route: for a live bot, for a sandbox, and whether a live bot
 * also wants the password. Null is for nobody. Written out, so that a route can't change
 * who may use it, or appear, without this changing too.
 */
const BOT_ROUTES: Record<string, [BotRole | null, BotRole | null, 'password'?]> = {
	'GET bots/:did': ['viewer', 'viewer'],
	'PATCH bots/:did': ['admin', 'developer'],
	'DELETE bots/:did': ['owner', 'developer', 'password'],
	'POST bots/:did/move': ['owner', null, 'password'],
	'GET bots/:did/tokens': ['viewer', 'viewer'],
	'POST bots/:did/tokens': ['admin', 'developer', 'password'],
	'DELETE bots/:did/tokens/:tokenId': ['admin', 'developer'],
	'POST bots/:did/tokens/:tokenId/replace': ['admin', 'developer', 'password'],
	'GET bots/:did/status': ['viewer', 'viewer'],
	'GET bots/:did/commands': ['viewer', 'viewer'],
	'GET bots/:did/servers': ['viewer', 'viewer'],
	'DELETE bots/:did/servers/:serverId': ['admin', 'developer'],
	'GET bots/:did/key': ['viewer', 'viewer'],
	'POST bots/:did/key/challenge': ['admin', 'developer'],
	'POST bots/:did/key': ['admin', 'developer', 'password'],
	'DELETE bots/:did/key': ['admin', 'developer'],
	'GET bots/:did/website': ['viewer', 'viewer'],
	'PUT bots/:did/website': ['admin', 'developer'],
	'DELETE bots/:did/website': ['admin', 'developer'],
	'POST bots/:did/website/secrets': ['admin', 'developer', 'password'],
	'DELETE bots/:did/website/secrets/:id': ['admin', 'developer'],
	'POST bots/:did/sandboxes': ['developer', null],
	'PATCH bots/:did/sandbox': ['admin', 'developer'],
	'POST bots/:did/reset': ['admin', 'developer'],
	'GET bots/:did/copy': ['viewer', 'viewer'],
	'POST bots/:did/copy': ['admin', 'developer'],
	'GET bots/:did/proposals': ['viewer', 'viewer'],
	'POST bots/:did/proposals': ['developer', null],
	'POST bots/:did/proposals/:proposal/approve': ['admin', 'developer'],
	'POST bots/:did/proposals/:proposal/refuse': ['admin', 'developer'],
	'DELETE bots/:did/proposals/:proposal': ['developer', null],
	'GET bots/:did/testers': ['viewer', 'viewer'],
	'POST bots/:did/testers': ['admin', 'developer'],
	'DELETE bots/:did/testers/:person': ['admin', 'developer'],
	'GET bots/:did/test-servers': ['viewer', 'viewer'],
	'POST bots/:did/test-servers': ['admin', 'developer'],
	'POST bots/:did/test-servers/:testServer/reset': ['admin', 'developer'],
	'DELETE bots/:did/test-servers/:testServer': ['admin', 'developer']
};
const TEAM_ROUTES: Record<string, [BotRole, 'password'?]> = {
	'GET bot-teams/:teamId': ['viewer'],
	'PATCH bot-teams/:teamId': ['owner'],
	'DELETE bot-teams/:teamId': ['owner', 'password'],
	'GET bot-teams/:teamId/members': ['viewer'],
	'POST bot-teams/:teamId/members': ['admin'],
	'PATCH bot-teams/:teamId/members/:member': ['admin'],
	'DELETE bot-teams/:teamId/members/:member': ['admin'],
	'POST bot-teams/:teamId/leave': ['viewer'],
	'GET bot-teams/:teamId/activity': ['viewer']
};

const reaches = (role: BotRole, least: BotRole | null) =>
	least !== null && BOT_ROLES.indexOf(role) >= BOT_ROLES.indexOf(least);

describe('who may do what', () => {
	it('knows every route that manages a bot or a team', () => {
		const managed = routes.filter(isManaged);
		expect(managed.map((route) => route.name).sort()).toEqual(
			[...Object.keys(BOT_ROUTES), ...Object.keys(TEAM_ROUTES), ...OPEN].sort()
		);
		const unguarded = managed.filter(
			({ handler, controller }) =>
				!new Reflector().getAllAndOverride(BOT_ROUTE, [handler, controller]) &&
				!new Reflector().getAllAndOverride(TEAM_ROUTE, [handler, controller])
		);
		expect(unguarded.map((route) => route.name).sort()).toEqual([...OPEN].sort());
	});

	const routeOf = (name: string) => routes.find((route) => route.name === name)!;

	it.each(Object.entries(BOT_ROUTES))('%s', async (name, [live, trial, password]) => {
		const route = routeOf(name);
		for (const role of BOT_ROLES) {
			check.mockClear();
			const onLive = await visit(route, person(role), { did: LIVE });
			expect([role, onLive]).toEqual([role, reaches(role, live) ? 'yes' : 403]);
			expect(check).toHaveBeenCalledTimes(password && reaches(role, live) ? 1 : 0);
			check.mockClear();
			const onTrial = await visit(route, person(role), { did: TRIAL });
			expect([role, onTrial]).toEqual([role, reaches(role, trial) ? 'yes' : 403]);
			expect(check).not.toHaveBeenCalled();
		}
		// Whoever can't see it doesn't learn that it exists.
		for (const who of ['stranger', 'tester', 'elsewhere', 'invited', 'solo']) {
			expect(await visit(route, person(who), { did: LIVE })).toBe(404);
			expect(await visit(route, person(who), { did: TRIAL })).toBe(404);
		}
		expect(await visit(route, person('admin'), { did: 'did:syr:own' })).toBe(404);
		expect(await visit(route, person('solo'), { did: 'did:syr:own' })).toBe('yes');
		// The token of one side doesn't reach the other.
		const token = { did: TRIAL, bot: true };
		expect(await visit(route, token, { did: LIVE })).not.toBe('yes');
		const itself = ['GET', 'POST'].some((verb) => name.startsWith(`${verb} bots/:did/key`));
		expect(await visit(route, token, { did: '@me' })).toBe(itself ? 'yes' : 403);
	});

	it.each(Object.entries(TEAM_ROUTES))('%s', async (name, [least, password]) => {
		const route = routeOf(name);
		const params = { teamId: 'bot_team:us' };
		for (const role of BOT_ROLES) {
			check.mockClear();
			expect([role, await visit(route, person(role), params)]).toEqual([
				role,
				reaches(role, least) ? 'yes' : 403
			]);
			expect(check).toHaveBeenCalledTimes(password && reaches(role, least) ? 1 : 0);
		}
		for (const who of ['stranger', 'tester', 'invited']) {
			expect(await visit(route, person(who), params)).toBe(404);
		}
		expect(await visit(route, { did: LIVE, bot: true }, params)).toBe(403);
	});

	it('lets makers and testers use a sandbox, and anyone use a live bot', async () => {
		const users = [];
		for (const who of [...BOT_ROLES, 'tester', 'stranger', 'elsewhere']) {
			if (await access.canUse(`did:syr:${who}`, TRIAL)) users.push(who);
			expect(await access.canUse(`did:syr:${who}`, LIVE)).toBe(true);
		}
		expect(users).toEqual(['developer', 'admin', 'owner', 'tester']);
		const off = { ...bots[1], ends_at: new Date(Date.now() - 1000) } as any;
		expect(await access.canUseBot('did:syr:owner', off)).toBe(false);
	});
});
