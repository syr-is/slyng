/** People who make bots together. */

import {
  WsOp,
  type BotEvent,
  type BotInvitation,
  type BotTeamMember,
  type BotTeamView,
  type InviteToTeam,
  type UpdateTeam,
  type UpdateTeamMember,
} from "@slyng/types";
import { withConfirm } from "../confirm.svelte";
import { idpJson, RequestError } from "../idp-fetch.js";
import type { PageParams } from "./integrations.svelte";
import { onWsEvent } from "./ws.svelte";

const send = <T>(path: string, method = "GET", body?: unknown) =>
  idpJson<T>(path, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const team = (id: string, more = "") =>
  `/bot-teams/${encodeURIComponent(id)}${more}`;
const member = (id: string, did: string) =>
  team(id, `/members/${encodeURIComponent(did)}`);
/** A site from before 1.4.1 has no teams. */
const orNone = <T>(list: Promise<T[]>) =>
  list.catch((err) => {
    if (err instanceof RequestError && err.status === 404) return [];
    throw err;
  });

export const listTeams = () => orNone(send<BotTeamView[]>("/bot-teams"));
export const getTeam = (id: string) => send<BotTeamView>(team(id));
export const createTeam = (name: string) =>
  send<BotTeamView>("/bot-teams", "POST", { name });
export const updateTeam = (id: string, input: UpdateTeam) =>
  send<BotTeamView>(team(id), "PATCH", input);
export const deleteTeam = (id: string) =>
  withConfirm((confirm) => send(team(id), "DELETE", confirm));
export const leaveTeam = (id: string) => send(team(id, "/leave"), "POST");

export const listTeamMembers = (id: string) =>
  send<BotTeamMember[]>(team(id, "/members"));
export const inviteToTeam = (id: string, input: InviteToTeam) =>
  withConfirm((confirm) =>
    send(team(id, "/members"), "POST", { ...input, ...confirm }),
  );
export const updateTeamMember = (
  id: string,
  did: string,
  input: UpdateTeamMember,
) =>
  withConfirm((confirm) =>
    send(member(id, did), "PATCH", { ...input, ...confirm }),
  );
export const removeTeamMember = (id: string, did: string) =>
  send(member(id, did), "DELETE");

export const listTeamActivity = (id: string, { limit, offset }: PageParams) =>
  send<{ items: BotEvent[]; total: number }>(
    team(id, `/activity?limit=${limit}&offset=${offset}`),
  );

export const listInvitations = () =>
  orNone(send<BotInvitation[]>("/bot-invitations"));
export const answerInvitation = (id: string, accept: boolean) =>
  send(
    `/bot-invitations/${encodeURIComponent(id)}/${accept ? "accept" : "refuse"}`,
    "POST",
  );
/** A team or a sandbox wants you. */
export const onInvited = (tell: (to: string) => void) =>
  onWsEvent(WsOp.INTEGRATIONS_UPDATE, (data) => {
    const { invited_to } = (data ?? {}) as { invited_to?: string };
    if (invited_to) tell(invited_to);
  });
