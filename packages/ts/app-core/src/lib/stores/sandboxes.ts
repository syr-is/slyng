/** Bots to try things out with, which belong to a live one. */

import type {
  BotComparison,
  BotProposal,
  BotView,
  CopyBot,
  CreateSandbox,
  ProposeCopy,
  SandboxTester,
  TestServerView,
  UpdateSandbox,
} from "@slyng/types";
import { idpJson } from "../idp-fetch.js";

const send = <T>(path: string, method = "GET", body?: unknown) =>
  idpJson<T>(path, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const bot = (did: string, more: string, id?: string) =>
  `/bots/${encodeURIComponent(did)}/${more}${id ? `/${encodeURIComponent(id)}` : ""}`;

export const createSandbox = (production: string, input: CreateSandbox) =>
  send<BotView>(bot(production, "sandboxes"), "POST", input);
export const updateSandbox = (did: string, input: UpdateSandbox) =>
  send<BotView>(bot(did, "sandbox"), "PATCH", input);
/** Clears what it gathered. Its settings, tokens and key stay. */
export const resetSandbox = (did: string) => send(bot(did, "reset"), "POST");

export const listTesters = (did: string) =>
  send<SandboxTester[]>(bot(did, "testers"));
export const inviteTester = (did: string, username: string) =>
  send(bot(did, "testers"), "POST", { username });
export const removeTester = (did: string, tester: string) =>
  send(bot(did, "testers", tester), "DELETE");

export const listTestServers = (did: string) =>
  send<TestServerView[]>(bot(did, "test-servers"));
export const createTestServer = (did: string) =>
  send<TestServerView>(bot(did, "test-servers"), "POST");
export const resetTestServer = (did: string, server: string) =>
  send(`${bot(did, "test-servers", server)}/reset`, "POST");
export const deleteTestServer = (did: string, server: string) =>
  send(bot(did, "test-servers", server), "DELETE");

/** What copying the settings of `from` to `to` would change. */
export const compareBots = (from: string, to: string) =>
  send<BotComparison>(`${bot(to, "copy")}?from=${encodeURIComponent(from)}`);
/** What was shown goes along, so that nothing else is copied. */
export const copyBot = (to: string, input: CopyBot) =>
  send(bot(to, "copy"), "POST", input);

export const listProposals = (did: string) =>
  send<BotProposal[]>(bot(did, "proposals"));
export const proposeCopy = (did: string, input: ProposeCopy) =>
  send<BotProposal>(bot(did, "proposals"), "POST", input);
export const approveProposal = (did: string, id: string, fingerprint: string) =>
  send(`${bot(did, "proposals", id)}/approve`, "POST", { fingerprint });
export const refuseProposal = (did: string, id: string) =>
  send(`${bot(did, "proposals", id)}/refuse`, "POST");
export const withdrawProposal = (did: string, id: string) =>
  send(bot(did, "proposals", id), "DELETE");
