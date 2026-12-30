/**
 * Client for exporting an account, importing a file into it, and moving an
 * account here from a file. The server does the work in the background: these
 * calls start it, and `stores/transfers.svelte` follows how it's going.
 */

import type {
  IdentityExportRequest,
  LocalAuthResponse,
  MoveRef,
  MoveUpload,
  RegisterWithImport,
  StartImport,
  StartMove,
  Transfer,
  TransferOverview,
  TransferUpload,
} from "@slyng/types";
import { idpJson, RequestError } from "../idp-fetch.js";
import { withSecondFactor } from "../second-factor.svelte";
import { putWithProgress } from "./upload-client.js";

const post = <T>(path: string, body: object = {}) =>
  idpJson<T>(path, { method: "POST", body: JSON.stringify(body) });

export const getTransfers = () =>
  idpJson<TransferOverview>("/identity/transfers");

export const requestExport = () => post<Transfer>("/identity/export");

export const requestImport = (input: StartImport) =>
  post<TransferUpload>("/identity/import", input);

export const importUploaded = () => post<Transfer>("/identity/import/uploaded");

export const deleteTransfer = (id: string) =>
  idpJson<{ success: boolean }>(
    `/identity/transfers/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  );

/** PUT the file to storage. `onProgress` gets percent. */
export async function uploadAccountFile(
  url: string,
  file: File,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
): Promise<void> {
  signal.throwIfAborted();
  // The address is signed for this type, and browsers disagree on what a zip is.
  const zip = file.slice(0, file.size, "application/zip");
  await putWithProgress(url, zip, signal, (part) => onProgress(part * 100));
}

function followDownload(url: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = "";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

let openDownload: (url: string) => void | Promise<void> = followDownload;

/** The apps set this to open the system browser: a webview may not save files. */
export function setDownloadOpener(open: (url: string) => Promise<void>): void {
  openDownload = open;
}

/** `password` signs the file. Leave it out when the key isn't kept on the server. */
export async function downloadExport(password?: string): Promise<void> {
  const { url } = await withSecondFactor((proof) =>
    post<{ url: string }>("/identity/export/download", {
      password,
      ...proof,
    } satisfies IdentityExportRequest),
  );
  await openDownload(url);
}

export const startMove = (input: StartMove) =>
  post<MoveUpload>("/auth/import", input);

export const moveUploaded = (ref: MoveRef) =>
  post<Transfer>("/auth/import/uploaded", ref);

const STATUS_EVERY_MS = 2500;

/** Nobody is signed in yet, so there is no socket to hear from: ask until it's checked. */
export async function waitForMove(
  ref: MoveRef,
  signal: AbortSignal,
  onUpdate: (transfer: Transfer) => void,
): Promise<Transfer> {
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, STATUS_EVERY_MS));
    signal.throwIfAborted();
    try {
      const transfer = await post<Transfer>("/auth/import/status", ref);
      if (transfer.status !== "queued" && transfer.status !== "working")
        return transfer;
      onUpdate(transfer);
    } catch (err) {
      // A bad connection or a busy server is worth another try. A refusal isn't.
      if (err instanceof RequestError && err.status < 500 && err.status !== 429)
        throw err;
    }
  }
}

/** Makes the account and signs in: exchange the returned bridge like any other sign-in. */
export const registerWithImport = (input: RegisterWithImport) =>
  post<LocalAuthResponse>("/auth/register-with-import", input);
