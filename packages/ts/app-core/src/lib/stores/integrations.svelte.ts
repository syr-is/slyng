/** Webhooks of a server and bots of your own. Loaded by the page that shows them. */

import {
	WsOp,
	type BotCommandView,
	type BotInstallView,
	type BotServerView,
	type BotTokenView,
	type BotView,
	type CreateBot,
	type CreateWebhook,
	type ListedBotView,
	type UpdateBot,
	type UpdateWebhook,
	type WebhookView
} from '@slyng/types';
import { getHost } from '../host.js';
import { idpJson } from '../idp-fetch.js';
import { onWsEvent } from './ws.svelte';

const post = (body?: unknown) => ({
	method: 'POST',
	...(body ? { body: JSON.stringify(body) } : {})
});
const patch = (body: unknown) => ({
	method: 'PATCH',
	body: JSON.stringify(body)
});
const bot = (did: string) => `/bots/${encodeURIComponent(did)}`;
const hooks = (serverId: string, id?: string) =>
	`/servers/${encodeURIComponent(serverId)}/webhooks${id ? `/${encodeURIComponent(id)}` : ''}`;

export const listBots = () => idpJson<BotView[]>('/bots');
export const createBot = (input: CreateBot) =>
	idpJson<{ bot: BotView; token: string }>('/bots', post(input));
export const updateBot = (did: string, input: UpdateBot) =>
	idpJson<BotView>(bot(did), patch(input));
export const deleteBot = (did: string) => idpJson(bot(did), { method: 'DELETE' });

export const listBotTokens = (did: string) => idpJson<BotTokenView[]>(`${bot(did)}/tokens`);
export const createBotToken = (did: string, name: string) =>
	idpJson<{ info: BotTokenView; token: string }>(`${bot(did)}/tokens`, post({ name }));
export const revokeBotToken = (did: string, id: string) =>
	idpJson(`${bot(did)}/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' });

export interface PageParams {
	limit: number;
	offset: number;
	order?: 'asc' | 'desc';
	q?: string;
}
function pageOf<T>(
	path: string,
	{ limit, offset, order, q }: PageParams,
	more: Record<string, string> = {}
) {
	const query = new URLSearchParams({
		...more,
		limit: String(limit),
		offset: String(offset)
	});
	if (order) query.set('order', order);
	if (q) query.set('q', q);
	return idpJson<{ items: T[]; total: number }>(`${path}?${query}`);
}
export const listBotCommands = (did: string, params: PageParams) =>
	pageOf<BotCommandView>(`${bot(did)}/commands`, params);
export const listBotServers = (did: string, params: PageParams) =>
	pageOf<BotServerView>(`${bot(did)}/servers`, params);
export const removeBotFromServer = (did: string, serverId: string) =>
	idpJson(`${bot(did)}/servers/${encodeURIComponent(serverId)}`, {
		method: 'DELETE'
	});

/** The public list, or what admins took off it. */
export const listPublicBots = (params: PageParams, blocked = false) =>
	pageOf<ListedBotView>(`/bots/listed`, params, blocked ? { blocked: 'true' } : {});
/** Only for admins of the site. */
export const setBotListing = (did: string, allowed: boolean) =>
	idpJson(`${bot(did)}/listing`, { method: allowed ? 'POST' : 'DELETE' });
export const onBotListChange = (reload: () => void) => onWsEvent(WsOp.BOT_LIST_UPDATE, reload);

export const getBotInstall = (did: string) => idpJson<BotInstallView>(`${bot(did)}/install`);
export const addBotToServer = (did: string, serverId: string, permissions: bigint) =>
	idpJson(
		`/servers/${encodeURIComponent(serverId)}/bots`,
		post({ did, permissions: permissions.toString() })
	);

/** Where a program finds this server. In the native app that isn't the page's own address. */
export const serverAddress = () => getHost() || window.location.origin;
export const botInstallLink = (did: string) => `${serverAddress()}/bots/${did}/install`;

export const listWebhooks = (serverId: string) => idpJson<WebhookView[]>(hooks(serverId));
export const createWebhook = (serverId: string, input: CreateWebhook) =>
	idpJson<{ webhook: WebhookView; url: string }>(hooks(serverId), post(input));
export const updateWebhook = (serverId: string, id: string, input: UpdateWebhook) =>
	idpJson<WebhookView>(hooks(serverId, id), patch(input));
export const renewWebhookUrl = (serverId: string, id: string) =>
	idpJson<{ url: string }>(`${hooks(serverId, id)}/url`, post());
export const deleteWebhook = (serverId: string, id: string) =>
	idpJson(hooks(serverId, id), { method: 'DELETE' });

/** Runs when they change anywhere. Returns a function that stops it. */
export const onIntegrationsChange = (reload: () => void) =>
	onWsEvent(WsOp.INTEGRATIONS_UPDATE, reload);
