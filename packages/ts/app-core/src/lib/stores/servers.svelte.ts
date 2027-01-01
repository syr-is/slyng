/**
 * Server + channel state for the current user. Realtime sidebar updates
 * via CHANNEL_CREATE / CHANNEL_UPDATE / CHANNEL_DELETE WS events.
 */

import { WsOp, type IdentityChanged } from "@slyng/types";
import type { Server, Channel, ChannelCategory } from "@slyng/client";
import { onWsEvent } from "./ws.svelte";
import { getAuth } from "./auth.svelte";
import {
  normalizeServer,
  normalizeChannel,
  normalizeCategory,
} from "./normalize";
import { followIds } from "../utils/rename-id";

export interface ServerData {
  id: string;
  name: string;
  icon_url?: string | null;
  banner_url?: string | null;
  invite_background_url?: string | null;
  description?: string | null;
  owner_id: string;
  member_count: number;
  /** False if bots can't act for members here. */
  bots_for_members?: boolean | null;
  /** The sandbox of a bot that it was made to try out. */
  sandbox_did?: string | null;
}

export interface CategoryData {
  id: string;
  name: string;
  position: number;
  server_id?: string;
}

export interface ChannelData {
  id: string;
  name?: string;
  type: string;
  server_id?: string;
  category_id?: string;
  position: number;
  topic?: string;
  slow_mode_seconds?: number;
  /** Dashboard channels only: the bot whose website it shows. */
  bot_did?: string;
  my_permissions?: string;
}

let servers = $state<ServerData[]>([]);
let activeServerId = $state<string | null>(null);
let activeServerOwnerId = $state<string | null>(null);
let serverChannels = $state<ChannelData[]>([]);
let serverCategories = $state<CategoryData[]>([]);
let channelsLoaded = $state(false);

export function getServerState() {
  return {
    get servers() {
      return servers;
    },
    get activeServerId() {
      return activeServerId;
    },
    get activeServerOwnerId() {
      return activeServerOwnerId;
    },
    get activeServer() {
      return activeServerId
        ? (servers.find((s) => s.id === activeServerId) ?? null)
        : null;
    },
    get channels() {
      return serverChannels;
    },
    get categories() {
      return serverCategories;
    },
    get channelsLoaded() {
      return channelsLoaded;
    },
  };
}

/** Upsert/patch a server record in the list (used by WS + local updates). */
export function upsertServer(server: Partial<ServerData> & { id: string }) {
  const idx = servers.findIndex((s) => s.id === server.id);
  if (idx < 0) {
    servers = [...servers, server as ServerData];
  } else {
    const next = [...servers];
    next[idx] = { ...next[idx], ...server };
    servers = next;
  }
}

export function removeServer(serverId: string) {
  servers = servers.filter((s) => s.id !== serverId);
}

export function setServers(data: Server[]) {
  servers = data.map(normalizeServer);
}

export function setActiveServer(serverId: string | null) {
  activeServerId = serverId;
  // Reset everything when switching servers
  activeServerOwnerId = null;
  serverChannels = [];
  serverCategories = [];
  channelsLoaded = false;
}

export function setActiveServerOwner(ownerId: string | null) {
  activeServerOwnerId = ownerId;
}

export function setServerChannels(channels: Channel[]) {
  const next = channels.map(normalizeChannel);
  // Loaded again and nothing is different: whatever is open stays as it is.
  if (JSON.stringify(next) !== JSON.stringify(serverChannels))
    serverChannels = next;
  channelsLoaded = true;
}

export function setServerCategories(cats: ChannelCategory[]) {
  serverCategories = cats.map(normalizeCategory);
}

export function reorderChannels(
  channelIds: string[],
  categoryId?: string | null,
) {
  const targets = serverChannels.filter((c) => channelIds.includes(c.id));
  const positions = targets.map((c) => c.position).sort((a, b) => a - b);
  while (positions.length < channelIds.length)
    positions.push((positions.at(-1) ?? -1) + 1);
  const posMap = new Map(channelIds.map((id, i) => [id, positions[i]]));
  serverChannels = serverChannels
    .map((c) => {
      if (!posMap.has(c.id)) return c;
      const update = { ...c, position: posMap.get(c.id)! };
      if (categoryId !== undefined)
        update.category_id = categoryId ?? undefined;
      return update;
    })
    .sort((a, b) => a.position - b.position);
}

export function reorderCategories(categoryIds: string[]) {
  const targets = serverCategories.filter((c) => categoryIds.includes(c.id));
  const positions = targets.map((c) => c.position).sort((a, b) => a - b);
  const posMap = new Map(categoryIds.map((id, i) => [id, positions[i]]));
  serverCategories = serverCategories
    .map((c) => (posMap.has(c.id) ? { ...c, position: posMap.get(c.id)! } : c))
    .sort((a, b) => a.position - b.position);
}

// ── Realtime sidebar updates ──

function matchesActiveServer(serverIdField: unknown): boolean {
  if (!activeServerId || !serverIdField) return false;
  return String(serverIdField) === activeServerId;
}

function addChannel(data: unknown) {
  const ch = data as ChannelData;
  if (!matchesActiveServer((ch as any).server_id)) return;
  if (serverChannels.some((c) => c.id === ch.id)) return;
  serverChannels = [...serverChannels, ch].sort(
    (a, b) => a.position - b.position,
  );
}

function changeChannel(data: unknown) {
  const ch = data as ChannelData;
  if (!matchesActiveServer((ch as any).server_id)) return;
  const idx = serverChannels.findIndex((c) => c.id === ch.id);
  if (idx < 0) return;
  const next = [...serverChannels];
  next[idx] = { ...next[idx], ...ch };
  serverChannels = next.sort((a, b) => a.position - b.position);
}

let channelEvents = 0;
/**
 * How many changes of channels and categories we have heard of. A list that was asked for
 * before the latest one may be older than what we have.
 */
export const countChannelEvents = () => channelEvents;
for (const op of [
  WsOp.CHANNEL_CREATE,
  WsOp.CHANNEL_UPDATE,
  WsOp.DASHBOARD_CHANNEL,
  WsOp.CHANNEL_DELETE,
  WsOp.CATEGORY_CREATE,
  WsOp.CATEGORY_UPDATE,
  WsOp.CATEGORY_DELETE,
]) {
  onWsEvent(op, () => channelEvents++);
}

onWsEvent(WsOp.CHANNEL_CREATE, addChannel);
onWsEvent(WsOp.CHANNEL_UPDATE, changeChannel);
onWsEvent(WsOp.DASHBOARD_CHANNEL, (data) => {
  changeChannel(data);
  addChannel(data);
});

onWsEvent(WsOp.CHANNEL_DELETE, (data) => {
  const { id, server_id } = data as { id: string; server_id: string };
  if (!matchesActiveServer(server_id)) return;
  serverChannels = serverChannels.filter((c) => c.id !== id);
});

onWsEvent(WsOp.SERVER_UPDATE, (data) => {
  const srv = data as { id: unknown } & Partial<ServerData>;
  if (!srv?.id) return;
  upsertServer({ ...(srv as any), id: String(srv.id) });
});

onWsEvent(WsOp.SERVER_DELETE, (data) => {
  const { id } = data as { id: string };
  if (!id) return;
  removeServer(String(id));
  if (activeServerId === String(id)) {
    activeServerId = null;
    activeServerOwnerId = null;
    serverChannels = [];
    channelsLoaded = false;
  }
});

// ── Category realtime ──

onWsEvent(WsOp.CATEGORY_CREATE, (data) => {
  const cat = data as CategoryData;
  if (!matchesActiveServer((cat as any).server_id)) return;
  if (serverCategories.some((c) => c.id === cat.id)) return;
  serverCategories = [...serverCategories, cat].sort(
    (a, b) => a.position - b.position,
  );
});

onWsEvent(WsOp.CATEGORY_UPDATE, (data) => {
  const cat = data as CategoryData;
  if (!matchesActiveServer((cat as any).server_id)) return;
  const idx = serverCategories.findIndex((c) => c.id === cat.id);
  if (idx < 0) return;
  const next = [...serverCategories];
  next[idx] = { ...next[idx], ...cat };
  serverCategories = next.sort((a, b) => a.position - b.position);
});

onWsEvent(WsOp.CATEGORY_DELETE, (data) => {
  const { id, server_id } = data as { id: string; server_id: string };
  if (!matchesActiveServer(server_id)) return;
  serverCategories = serverCategories.filter((c) => c.id !== id);
});

// If the local user is kicked/banned from a server, MEMBER_REMOVE arrives on
// the server topic. Strip the server from the rail so the user can't keep
// pretending to be in it (layout-level guards handle the redirect).
onWsEvent(WsOp.MEMBER_REMOVE, (data) => {
  const { user_id, server_id } = data as {
    user_id?: string;
    server_id?: string;
  };
  if (!user_id || !server_id) return;
  const selfDid = getAuth().identity?.did;
  if (!selfDid || user_id !== selfDid) return;
  removeServer(String(server_id));
});

followIds(() => [servers, serverChannels, serverCategories]);
onWsEvent(WsOp.IDENTITY_CHANGED, (data) => {
  const { from, to } = data as IdentityChanged;
  if (activeServerOwnerId === from) activeServerOwnerId = to;
});
