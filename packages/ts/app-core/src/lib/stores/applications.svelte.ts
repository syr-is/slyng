/**
 * Applications to join servers: your own, and how many are waiting for you to
 * answer on the active server.
 */
import {
  APPLY_AGAIN_MS,
  WsOp,
  type ApplicationCreate,
  type ApplicationDecision,
  type ApplicationStatus,
  type ApplicationUpdate,
  type ServerApplication,
} from "@slyng/types";
import { SvelteMap } from "svelte/reactivity";
import { idpJson } from "../idp-fetch.js";
import { followIds } from "../utils/rename-id";
import { getAuth } from "./auth.svelte";
import { getPerms } from "./perms.svelte";
import { getServerState } from "./servers.svelte";
import { onWsEvent } from "./ws.svelte";

/** The latest one for each server. */
const mine = new SvelteMap<string, ServerApplication>();
let loadedFor = $state<string | null>(null);
let waiting = $state<{ serverId: string; count: number } | null>(null);
let revision = $state(0);

const at = (serverId: string) =>
  `/servers/${encodeURIComponent(serverId)}/applications`;

export function getApplications() {
  return {
    /** Your latest application to this server. */
    mine: (serverId: string): ServerApplication | null =>
      mine.get(serverId) ?? null,
    get loaded() {
      return !!loadedFor && loadedFor === getAuth().identity?.did;
    },
    /** Open ones on the active server; 0 for anyone who can't answer them. */
    get waiting() {
      return waiting && waiting.serverId === getServerState().activeServerId
        ? waiting.count
        : 0;
    },
    /** Changes whenever the active server's applications do. */
    get revision() {
      return revision;
    },
  };
}

/** When someone who was declined can try again, or null if they can now. */
export function applyAgainAt(
  application: ServerApplication | null,
): Date | null {
  if (application?.status !== "declined" || !application.decided_at)
    return null;
  const again = new Date(
    new Date(application.decided_at).getTime() + APPLY_AGAIN_MS,
  );
  return again > new Date() ? again : null;
}

export async function loadMyApplications(): Promise<void> {
  const did = getAuth().identity?.did ?? null;
  const rows = await idpJson<ApplicationUpdate[]>("/users/@me/applications");
  const open = [...mine.values()]
    .filter((a) => a.status === "open")
    .map((a) => a.id);
  mine.clear();
  for (const { application } of rows)
    mine.set(application.server_id, application);
  loadedFor = did;
  for (const update of rows)
    if (open.includes(update.application.id)) announce(update);
}

const listeners = new Set<(update: ApplicationUpdate) => void>();
/** When one of your own is answered. */
export function onApplicationAnswered(
  tell: (update: ApplicationUpdate) => void,
): () => void {
  listeners.add(tell);
  return () => listeners.delete(tell);
}
function announce(update: ApplicationUpdate) {
  if (!["accepted", "declined"].includes(update.application.status)) return;
  for (const tell of listeners) tell(update);
}

export async function sendApplication(
  serverId: string,
  body: ApplicationCreate,
): Promise<void> {
  const application = await idpJson<ServerApplication>(at(serverId), {
    method: "POST",
    body: JSON.stringify(body),
  });
  mine.set(serverId, application);
}

export async function withdrawApplication(serverId: string): Promise<void> {
  await idpJson(`${at(serverId)}/@me`, { method: "DELETE" });
  const application = mine.get(serverId);
  if (application) mine.set(serverId, { ...application, status: "withdrawn" });
}

export function listApplications(
  serverId: string,
  params: {
    limit: number;
    offset: number;
    order?: string;
    status?: ApplicationStatus;
  },
): Promise<{ items: ServerApplication[]; total: number }> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value) query.set(key, String(value));
  return idpJson(`${at(serverId)}?${query}`);
}

export const answerApplication = (
  serverId: string,
  applicationId: string,
  body: ApplicationDecision,
) =>
  idpJson<ServerApplication>(
    `${at(serverId)}/${encodeURIComponent(applicationId)}/answer`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );

export async function refreshWaitingApplications(
  serverId: string,
): Promise<void> {
  if (!getPerms().canReviewApplications) {
    waiting = null;
    return;
  }
  try {
    const { total } = await listApplications(serverId, {
      limit: 1,
      offset: 0,
      status: "open",
    });
    waiting = { serverId, count: total };
  } catch {
    // Only a badge: the list itself shows an error if it can't load.
  }
}

onWsEvent(WsOp.APPLICATION_UPDATE, (data) => {
  const update = data as ApplicationUpdate;
  const { application } = update;
  const { server_id, user_id } = application;
  if (user_id === getAuth().identity?.did) {
    mine.set(server_id, application);
    announce(update);
    return;
  }
  if (server_id !== getServerState().activeServerId) return;
  revision++;
  void refreshWaitingApplications(server_id);
});

// What happened while the connection was gone.
onWsEvent(WsOp.READY, () => {
  if (loadedFor) void loadMyApplications().catch(() => {});
  const active = getServerState().activeServerId;
  if (active && waiting) void refreshWaitingApplications(active);
});

followIds(() => [mine]);
