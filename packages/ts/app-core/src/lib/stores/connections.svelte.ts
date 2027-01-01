/** The bots and websites someone approved, and what they may do. */

import { WsOp, type Connection } from "@slyng/types";
import { idpJson } from "../idp-fetch.js";
import { onWsEvent } from "./ws.svelte";

const remove = (path: string) =>
  idpJson(`/connections/${path}`, { method: "DELETE" });

/** All of it, with every grant. */
export const removeConnection = (id: string) => remove(encodeURIComponent(id));
/** Only one of its grants. */
export const endGrant = (grantId: string) =>
  remove(`grants/${encodeURIComponent(grantId)}`);

/** Kept up to date. Call it while a component is being made. */
export function watchConnections() {
  let list = $state<Connection[] | null>(null);
  let failed = $state(false);
  let latest = 0;

  async function reload() {
    const turn = ++latest;
    try {
      const found = await idpJson<Connection[]>("/connections");
      if (turn !== latest) return;
      list = found;
      failed = false;
    } catch {
      if (turn === latest) failed = true;
    }
  }

  $effect(() => {
    void reload();
    const stop = onWsEvent(WsOp.CONNECTIONS_UPDATE, reload);
    return () => {
      latest++;
      stop();
    };
  });

  return {
    /** Null until it is known. */
    get list() {
      return list;
    },
    get failed() {
      return failed;
    },
  };
}
