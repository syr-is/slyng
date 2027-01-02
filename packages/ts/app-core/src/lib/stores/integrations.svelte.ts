/** Webhooks of a server and bots of your own. Loaded by the page that shows them. */

import {
  WsOp,
  type BotAction,
  type BotCommandView,
  type BotInstallView,
  type BotKeyView,
  type BotServerView,
  type BotStatus,
  type BotTokenView,
  type BotView,
  type ConversationBot,
  type CreateBot,
  type CreateWebhook,
  type ListedBotView,
  type PermissionAnswer,
  type PermissionAnswered,
  type PermissionAsk,
  type UpdateBot,
  type UpdateWebhook,
  type WebhookView,
} from "@slyng/types";
import { makeProof, newSeed, seedSigner, seedToText } from "@slyng/key-trees";
import { withConfirm } from "../confirm.svelte";
import { getHost } from "../host.js";
import { idpJson, RequestError } from "../idp-fetch.js";
import { displayName, resolveProfile } from "./profiles.svelte";
import { onWsEvent } from "./ws.svelte";

const post = (body?: unknown) => ({
  method: "POST",
  ...(body ? { body: JSON.stringify(body) } : {}),
});
const patch = (body: unknown) => ({
  method: "PATCH",
  body: JSON.stringify(body),
});
const bot = (did: string) => `/bots/${encodeURIComponent(did)}`;
const hooks = (serverId: string, id?: string) =>
  `/servers/${encodeURIComponent(serverId)}/webhooks${id ? `/${encodeURIComponent(id)}` : ""}`;

export const listBots = () => idpJson<BotView[]>("/bots");
/** Null if there is none, or none that they may see. */
export async function getBot(did: string): Promise<BotView | null> {
  try {
    return await idpJson<BotView>(bot(did));
  } catch (err) {
    if (!(err instanceof RequestError) || err.status !== 404) throw err;
    // A site from before 1.4.1 only knows the whole list.
    return (await listBots()).find((one) => one.did === did) ?? null;
  }
}
export const createBot = (input: CreateBot) =>
  idpJson<{ bot: BotView; token: string }>("/bots", post(input));
export const updateBot = (did: string, input: UpdateBot) =>
  idpJson<BotView>(bot(did), patch(input));
/** A live one wants the password before. */
export const deleteBot = (did: string) =>
  withConfirm((confirm) =>
    idpJson(bot(did), { method: "DELETE", body: JSON.stringify(confirm) }),
  );
/** Into a team, or with null out of it to yourself. */
export const moveBot = (did: string, team_id: string | null) =>
  withConfirm((confirm) =>
    idpJson<BotView>(`${bot(did)}/move`, post({ team_id, ...confirm })),
  );
/** What you can do with a bot. Without teams on the site that is everything. */
export const mayWith = ({ can }: BotView, action: BotAction) =>
  can?.includes(action) ?? true;

export const listBotTokens = (did: string) =>
  idpJson<BotTokenView[]>(`${bot(did)}/tokens`);
export const createBotToken = (did: string, name: string) =>
  withConfirm((confirm) =>
    idpJson<{ info: BotTokenView; token: string }>(
      `${bot(did)}/tokens`,
      post({ name, ...confirm }),
    ),
  );
/** A new one of the same name. The old one goes on for this many hours. */
export const replaceBotToken = (
  did: string,
  id: string,
  overlap_hours: number,
) =>
  withConfirm((confirm) =>
    idpJson<{ info: BotTokenView; token: string }>(
      `${bot(did)}/tokens/${encodeURIComponent(id)}/replace`,
      post({ overlap_hours, ...confirm }),
    ),
  );
/** Whether it runs, and how much it is used. */
export const getBotStatus = (did: string) =>
  idpJson<BotStatus>(`${bot(did)}/status`);
export const revokeBotToken = (did: string, id: string) =>
  idpJson(`${bot(did)}/tokens/${encodeURIComponent(id)}`, { method: "DELETE" });

/** The bot's own key and the address of this site, as signatures name it. */
export interface BotKeyInfo {
  key: BotKeyView | null;
  site: string;
}
export const getBotKey = (did: string) =>
  idpJson<BotKeyInfo>(`${bot(did)}/key`);
/**
 * Makes a key here and registers its public half. Gives back the private one, which
 * the site never gets and which can't be shown again.
 */
export async function makeBotKey(
  did: string,
  replace?: { compromised_since?: string },
): Promise<string> {
  const seed = newSeed();
  // A proof counts once, so each try needs a new one.
  await withConfirm(async (confirm) => {
    const { challenge, site } = await idpJson<{
      challenge: string;
      site: string;
    }>(`${bot(did)}/key/challenge`, post());
    const proof = await makeProof(
      { bot: did, site, challenge },
      seedSigner(seed),
    );
    await idpJson(
      `${bot(did)}/key`,
      post({
        proof,
        ...(replace && { replace: true, ...replace }),
        ...confirm,
      }),
    );
  });
  return seedToText(seed);
}
export const endBotKey = (did: string, compromised_since?: string) =>
  idpJson(`${bot(did)}/key`, {
    method: "DELETE",
    body: JSON.stringify({ compromised_since }),
  });

/** What a bot asks of whoever is signed in. */
const request = (id: string) => `/grant-requests/${encodeURIComponent(id)}`;
export const getPermissionAsk = (id: string) =>
  idpJson<PermissionAsk>(request(id));
export const allowPermission = (id: string, answer: PermissionAnswer) =>
  idpJson<PermissionAnswered>(`${request(id)}/allow`, post(answer));
export const refusePermission = (id: string) =>
  idpJson<PermissionAnswered>(`${request(id)}/refuse`, post());
/** The pages of the app. Not those where another site sends people to sign in. */
const PAGES =
  /^\/(channels|posts|bots|developers|settings|invite|permissions|home|explore|tags|p|u)(\/|$)/;

/** Whether an address is on the site the app is connected to. */
export function isOurs(href: string): boolean {
  try {
    return new URL(href).origin === new URL(serverAddress()).origin;
  } catch {
    return false;
  }
}

/** Where an address is in the app, if it is one of its pages. */
export function appPath(href: string): string | null {
  if (!isOurs(href)) return null;
  const { pathname, search, hash } = new URL(href);
  return PAGES.test(pathname) ? pathname + search + hash : null;
}

/** Bots that read a direct message because someone in it lets them. */
export const listConversationBots = (channelId: string) =>
  idpJson<ConversationBot[]>(
    `/channels/${encodeURIComponent(channelId)}/bots`,
  ).catch((err) => {
    // A site from before 1.4.1 doesn't know this, and has no such bots.
    if (err instanceof RequestError && err.status === 404) return [];
    throw err;
  });

export interface PageParams {
  limit: number;
  offset: number;
  order?: "asc" | "desc";
  q?: string;
}
function pageOf<T>(
  path: string,
  { limit, offset, order, q }: PageParams,
  more: Record<string, string> = {},
) {
  const query = new URLSearchParams({
    ...more,
    limit: String(limit),
    offset: String(offset),
  });
  if (order) query.set("order", order);
  if (q) query.set("q", q);
  return idpJson<{ items: T[]; total: number }>(`${path}?${query}`);
}
export const listBotCommands = (did: string, params: PageParams) =>
  pageOf<BotCommandView>(`${bot(did)}/commands`, params);
export const listBotServers = (did: string, params: PageParams) =>
  pageOf<BotServerView>(`${bot(did)}/servers`, params);
export const removeBotFromServer = (did: string, serverId: string) =>
  idpJson(`${bot(did)}/servers/${encodeURIComponent(serverId)}`, {
    method: "DELETE",
  });

/** The public list, or what admins took off it. */
export const listPublicBots = (params: PageParams, blocked = false) =>
  pageOf<ListedBotView>(
    `/bots/listed`,
    params,
    blocked ? { blocked: "true" } : {},
  );
/** Only for admins of the site. */
export const setBotListing = (did: string, allowed: boolean) =>
  idpJson(`${bot(did)}/listing`, { method: allowed ? "POST" : "DELETE" });
export const onBotListChange = (reload: () => void) =>
  onWsEvent(WsOp.BOT_LIST_UPDATE, reload);

export const getBotInstall = (did: string) =>
  idpJson<BotInstallView>(`${bot(did)}/install`);
export const addBotToServer = (
  did: string,
  serverId: string,
  permissions: bigint,
) =>
  idpJson(
    `/servers/${encodeURIComponent(serverId)}/bots`,
    post({ did, permissions: permissions.toString() }),
  );

/** Where a program finds this server. In the native app that isn't the page's own address. */
export const serverAddress = () => getHost() || window.location.origin;
/** Bots that act for people are all on this site. */
export const botName = (did: string) =>
  displayName(resolveProfile(did, serverAddress()), did);
export const botInstallLink = (did: string) =>
  `${serverAddress()}/bots/${did}/install`;

export const listWebhooks = (serverId: string) =>
  idpJson<WebhookView[]>(hooks(serverId));
export const createWebhook = (serverId: string, input: CreateWebhook) =>
  idpJson<{ webhook: WebhookView; url: string }>(hooks(serverId), post(input));
export const updateWebhook = (
  serverId: string,
  id: string,
  input: UpdateWebhook,
) => idpJson<WebhookView>(hooks(serverId, id), patch(input));
export const renewWebhookUrl = (serverId: string, id: string) =>
  idpJson<{ url: string }>(`${hooks(serverId, id)}/url`, post());
export const deleteWebhook = (serverId: string, id: string) =>
  idpJson(hooks(serverId, id), { method: "DELETE" });

/** Runs when they change anywhere. Returns a function that stops it. */
export const onIntegrationsChange = (reload: () => void) =>
  onWsEvent(WsOp.INTEGRATIONS_UPDATE, () => reload());

/** A bot of theirs got a key, which they should know in case it wasn't them. */
export const onNewBotKey = (tell: (bot: string) => void) =>
  onWsEvent(WsOp.INTEGRATIONS_UPDATE, (data) => {
    const { new_key_for: name } = (data ?? {}) as { new_key_for?: string };
    if (name) tell(name);
  });
