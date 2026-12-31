/** Bots' own websites, opened from a channel, a call or direct messages. */

import {
  WsOp,
  type DashboardChoice,
  type DashboardView,
  type OpenedDashboard,
  type SharedDashboard,
} from "@slyng/types";
import { untrack } from "svelte";
import { apiUrl } from "../host.js";
import { idpJson, RequestError } from "../idp-fetch.js";
import { onWsEvent } from "./ws.svelte";

let openInBrowser: ((url: string) => Promise<void>) | null = null;

/**
 * The desktop and phone apps set this. A page inside them is too close to the
 * app's own commands, so there a dashboard only ever opens in the system browser.
 */
export function setDashboardOpener(open: (url: string) => Promise<void>): void {
  openInBrowser = open;
}
export const opensInBrowser = () => openInBrowser !== null;

const inChannel = (id: string) =>
  `/channels/${encodeURIComponent(id)}/dashboards`;

export const listDashboards = (channelId: string) =>
  idpJson<DashboardView[]>(inChannel(channelId));
export const listDashboardChoices = (serverId: string) =>
  idpJson<DashboardChoice[]>(
    `/servers/${encodeURIComponent(serverId)}/dashboards`,
  );

/** The address of the page around it, which works once and for a minute. */
export async function openDashboard(
  channelId: string,
  { bot_did, origin }: DashboardView,
): Promise<string> {
  const { path } = await idpJson<OpenedDashboard>(
    `${inChannel(channelId)}/open`,
    {
      method: "POST",
      body: JSON.stringify({ bot_did, origin }),
    },
  );
  return apiUrl(path);
}
export async function openDashboardOutside(
  channelId: string,
  dashboard: DashboardView,
): Promise<void> {
  if (openInBrowser)
    return openInBrowser(await openDashboard(channelId, dashboard));
  // Opened first, while the click still counts, and then sent on its way.
  const tab = window.open("", "_blank");
  if (!tab) throw new Error("Your browser blocked the new tab");
  try {
    const url = await openDashboard(channelId, dashboard);
    tab.opener = null;
    tab.location.replace(url);
  } catch (err) {
    tab.close();
    throw err;
  }
}

export const listSharedDashboards = () =>
  idpJson<SharedDashboard[]>("/dashboards/shared");
export const stopSharing = (botDid: string) =>
  idpJson(`/dashboards/shared/${encodeURIComponent(botDid)}`, {
    method: "DELETE",
  });

/**
 * What can be opened in a channel, call or conversation, kept up to date. Call it
 * while a component is being made. `botDid` is the bot of a dashboard channel.
 */
export function watchDashboards(
  channelId: () => string,
  botDid: () => string | undefined,
) {
  let list = $state<DashboardView[]>([]);
  let loaded = $state(false);
  let failed = $state(false);
  let latest = 0;

  async function reload() {
    const turn = ++latest;
    try {
      const found = await listDashboards(channelId());
      if (turn !== latest) return;
      list = found;
      failed = false;
    } catch (err) {
      if (turn !== latest) return;
      // Not for a lost connection, which would close what is open.
      if (err instanceof RequestError) list = [];
      failed = true;
    }
    loaded = true;
  }
  /** Whoever this is, whether they are around matters here. */
  const ifConcerned = (data: unknown) => {
    const { did, user_id } = data as { did?: string; user_id?: string };
    const who = did ?? user_id;
    if (who === botDid() || list.some((d) => d.bot_did === who)) void reload();
  };

  $effect(() => {
    channelId();
    list = [];
    loaded = false;
    void untrack(reload);
    const stops = [
      onWsEvent(WsOp.DASHBOARD_UPDATE, reload),
      onWsEvent(WsOp.MEMBER_UPDATE, ifConcerned),
      onWsEvent(WsOp.MEMBER_REMOVE, ifConcerned),
      // Also what a deleted bot says last.
      onWsEvent(WsOp.PROFILE_UPDATE, ifConcerned),
      onWsEvent(WsOp.VOICE_STATE_UPDATE_BROADCAST, (data) => {
        const { action, channel_id } = data as {
          action?: string;
          channel_id?: string | null;
        };
        // Someone who leaves is announced without the channel.
        if (action === "state_update") return;
        if (!channel_id || channel_id === channelId()) void reload();
      }),
    ];
    return () => {
      latest++;
      stops.forEach((stop) => stop());
    };
  });

  return {
    get list() {
      return list;
    },
    get loaded() {
      return loaded;
    },
    get failed() {
      return failed;
    },
  };
}

/** Runs when what you share with a dashboard may have changed. Returns a function that stops it. */
export function onSharingChange(reload: () => void): () => void {
  // A deleted bot only says that its profile changed.
  const stops = [WsOp.DASHBOARD_UPDATE, WsOp.PROFILE_UPDATE].map((op) =>
    onWsEvent(op, reload),
  );
  return () => stops.forEach((stop) => stop());
}
