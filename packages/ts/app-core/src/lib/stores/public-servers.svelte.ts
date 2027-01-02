/** The site's public list of servers, and what a server says about itself there. */
import {
  WsOp,
  type JoinAnswer,
  type ListedServer,
  type ServerListing,
  type ServerListingView,
} from "@slyng/types";
import { api } from "../api.js";
import { idpJson } from "../idp-fetch.js";
import { setServers } from "./servers.svelte";
import { onWsEvent } from "./ws.svelte";

const at = (serverId: string) => `/servers/${encodeURIComponent(serverId)}`;

export function listPublicServers(params: {
  limit: number;
  offset: number;
  q?: string;
  tag?: string;
  /** What admins took off it, only for them. */
  blocked?: boolean;
}): Promise<{ items: ListedServer[]; total: number }> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value) query.set(key, String(value));
  return idpJson(`/servers/listed?${query}`);
}

/** Only for admins of the site. */
export const allowServerListing = (serverId: string, allowed: boolean) =>
  idpJson(`${at(serverId)}/listing`, { method: allowed ? "POST" : "DELETE" });

export const onServerListChange = (reload: () => void) =>
  onWsEvent(WsOp.SERVER_LIST_UPDATE, reload);

export const getServerListing = (serverId: string) =>
  idpJson<ServerListingView>(`${at(serverId)}/listing`);

export const saveServerListing = (serverId: string, listing: ServerListing) =>
  idpJson<ServerListingView>(`${at(serverId)}/listing`, {
    method: "PATCH",
    body: JSON.stringify(listing),
  });

/** In, or the questions to answer first. */
export async function joinListedServer(serverId: string): Promise<JoinAnswer> {
  const answer = await idpJson<JoinAnswer>(`${at(serverId)}/join`, {
    method: "POST",
  });
  if (!("application_required" in answer)) await reloadServers();
  return answer;
}

/** After getting into one, so that it turns up in the left column. */
export async function reloadServers(): Promise<void> {
  setServers(await api.servers.list());
}
