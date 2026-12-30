/**
 * The export and import of the signed-in account. The server sends news while
 * they run; what it can't deliver is made up for by asking again.
 */

import { WsOp, type Transfer, type TransferOverview } from "@slyng/types";
import {
  deleteTransfer,
  getTransfers,
  importUploaded,
  requestExport,
  requestImport,
  uploadAccountFile,
} from "../upload/identity-migration";
import { getAuth } from "./auth.svelte";
import { invalidateProfile, resolveProfile } from "./profiles.svelte";
import { getWsState, onWsEvent } from "./ws.svelte";

/** Ask again after this long without news. */
const QUIET_MS = 20_000;

let overview = $state.raw<TransferOverview | null>(null);
/** Percent sent of the file being uploaded from here. */
let uploaded = $state<number | null>(null);
let upload: AbortController | null = null;

const auth = getAuth();
const ws = getWsState();

const isRunning = (transfer: Transfer | null | undefined) =>
  transfer?.status === "queued" || transfer?.status === "working";

export function getTransferState() {
  return {
    get overview() {
      return overview;
    },
    get uploaded() {
      return uploaded;
    },
  };
}

type Listener = (transfer: Transfer) => void;
const listeners = new Set<Listener>();
let watchers = 0;

/** Told when one finishes or fails while no screen is showing it. */
export function onTransferSettled(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Call while a screen shows transfers. Returns what to call when it closes. */
export function watchTransfers(): () => void {
  watchers++;
  return () => void watchers--;
}

function apply(next: Transfer): void {
  if (!overview) return;
  const current = overview[next.kind];
  if (current && current.id !== next.id && current.created_at > next.created_at)
    return;
  const known = current?.id === next.id;
  // An answer that was on its way while it moved on.
  if (
    known &&
    isRunning(next) &&
    ["ready", "done", "failed"].includes(current.status)
  )
    return;
  if (known && next.status === "uploading" && current.status !== "uploading")
    return;
  overview = { ...overview, [next.kind]: next };

  if (!known || !isRunning(current) || isRunning(next)) return;
  const me = auth.identity;
  if (next.status === "done" && me) {
    invalidateProfile(me.did);
    resolveProfile(me.did, me.syr_instance_url);
  }
  if (!watchers) for (const listener of listeners) listener(next);
}

function forget(transfer: Transfer): void {
  if (overview?.[transfer.kind]?.id === transfer.id) {
    overview = { ...overview, [transfer.kind]: null };
  }
}

export async function loadTransfers(): Promise<void> {
  const did = auth.identity?.did;
  const fresh = await getTransfers();
  if (auth.identity?.did !== did) return;
  const before = overview;
  overview = {
    ...fresh,
    export: before?.export ?? null,
    import: before?.import ?? null,
  };
  for (const kind of ["export", "import"] as const) {
    const transfer = fresh[kind];
    if (transfer) apply(transfer);
    else overview = { ...overview, [kind]: null };
  }
}

onWsEvent(WsOp.TRANSFER_UPDATE, (data) => apply(data as Transfer));

/** Keep up with the server for as long as the calling effect lives. */
export function followTransfers(): void {
  const refresh = () => void loadTransfers().catch(() => {});

  $effect(() => {
    if (ws.connected) refresh();
  });
  $effect(() => {
    if (!isRunning(overview?.export) && !isRunning(overview?.import)) return;
    // Starts over with every update, so it only fires when they stop coming.
    const timer = setInterval(refresh, QUIET_MS);
    return () => clearInterval(timer);
  });
  $effect(() => () => {
    upload?.abort();
    overview = null;
  });
}

export async function startExport(): Promise<void> {
  apply(await requestExport());
}

/** Resolves once the file is uploaded, or the upload was cancelled. */
export async function importFile(file: File): Promise<void> {
  if (upload) return;
  const { signal } = (upload = new AbortController());
  uploaded = 0;
  let started: Transfer | null = null;
  try {
    // Left over from an upload that was cut off.
    const stale = overview?.import;
    if (stale?.status === "uploading") await removeTransfer(stale);
    const { transfer, upload_url } = await requestImport({ size: file.size });
    started = transfer;
    apply(transfer);
    await uploadAccountFile(
      upload_url,
      file,
      signal,
      (percent) => (uploaded = percent),
    );
    apply(await importUploaded());
  } catch (err) {
    if (started) await removeTransfer(started).catch(() => {});
    if (!signal.aborted) throw err;
  } finally {
    upload = null;
    uploaded = null;
  }
}

/** Cancel one that is running, or put away one that is over. */
export async function removeTransfer(transfer: Transfer): Promise<void> {
  await deleteTransfer(transfer.id);
  forget(transfer);
}

export const cancelUpload = () => upload?.abort();
