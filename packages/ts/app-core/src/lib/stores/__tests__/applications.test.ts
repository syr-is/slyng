import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { APPLY_AGAIN_MS, WsOp, type ApplicationUpdate } from "@slyng/types";

const handlers = new Map<number, Set<(data: unknown) => void>>();
vi.mock("../ws.svelte", () => ({
  send: () => {},
  onWsEvent: (op: number, handler: (data: unknown) => void) => {
    handlers.set(op, (handlers.get(op) ?? new Set()).add(handler));
  },
}));
vi.mock("../auth.svelte", () => ({
  getAuth: () => ({ identity: { did: "did:syr:teo" } }),
}));
const emit = (op: number, data: unknown = {}) =>
  handlers.get(op)?.forEach((handler) => void handler(data));
const store = await import("../applications.svelte");

const update = (status: string, user_id = "did:syr:teo") =>
  ({
    application: {
      id: "server_application:1",
      server_id: "server:club",
      user_id,
      status,
      decided_at: new Date().toISOString(),
    },
    server_name: "Tea Club",
  }) as ApplicationUpdate;

let answer: ApplicationUpdate[] = [];
beforeEach(() => vi.stubGlobal("fetch", async () => Response.json(answer)));
afterEach(() => vi.unstubAllGlobals());

it("tells once when an application is answered, also one missed while offline", async () => {
  const told: string[] = [];
  const stop = store.onApplicationAnswered(({ application }) =>
    told.push(application.status),
  );
  answer = [update("open")];
  await store.loadMyApplications();
  expect(store.getApplications().mine("server:club")?.status).toBe("open");

  emit(WsOp.APPLICATION_UPDATE, update("accepted", "did:syr:someone"));
  expect(told).toEqual([]);

  answer = [update("accepted")];
  emit(WsOp.READY);
  await vi.waitFor(() => expect(told).toEqual(["accepted"]));
  await store.loadMyApplications();
  expect(told).toEqual(["accepted"]);

  emit(WsOp.APPLICATION_UPDATE, update("declined"));
  expect(told).toEqual(["accepted", "declined"]);
  stop();
});

it("knows when someone can apply again", () => {
  const { application } = update("declined");
  expect(store.applyAgainAt(application)).not.toBeNull();
  const long = new Date(Date.now() - APPLY_AGAIN_MS - 1).toISOString();
  expect(store.applyAgainAt({ ...application, decided_at: long })).toBeNull();
  expect(
    store.applyAgainAt({ ...application, status: "withdrawn" }),
  ).toBeNull();
});
