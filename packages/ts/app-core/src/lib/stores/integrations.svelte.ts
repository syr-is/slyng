/** Webhooks of a server and bots of your own. Loaded by the settings page that shows them. */

import {
	WsOp,
	type BotView,
	type CreateBot,
	type CreateWebhook,
	type UpdateBot,
	type UpdateWebhook,
	type WebhookView
} from '@slyng/types';
import { idpJson } from '../idp-fetch.js';
import { onWsEvent } from './ws.svelte';

const post = (body?: unknown) => ({
	method: 'POST',
	...(body ? { body: JSON.stringify(body) } : {})
});
const patch = (body: unknown) => ({ method: 'PATCH', body: JSON.stringify(body) });
const bot = (did: string) => `/bots/${encodeURIComponent(did)}`;
const hooks = (serverId: string, id?: string) =>
	`/servers/${encodeURIComponent(serverId)}/webhooks${id ? `/${encodeURIComponent(id)}` : ''}`;

export const listBots = () => idpJson<BotView[]>('/bots');
export const createBot = (input: CreateBot) =>
	idpJson<{ bot: BotView; token: string }>('/bots', post(input));
export const updateBot = (did: string, input: UpdateBot) =>
	idpJson<BotView>(bot(did), patch(input));
export const renewBotToken = (did: string) =>
	idpJson<{ token: string }>(`${bot(did)}/token`, post());
export const deleteBot = (did: string) => idpJson(bot(did), { method: 'DELETE' });
export const addBotToServer = (did: string, serverId: string) =>
	idpJson<BotView>(`/servers/${encodeURIComponent(serverId)}/bots`, post({ did }));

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
