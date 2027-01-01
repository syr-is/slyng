/** Sign in with Slyng: the page that asks, and the website of a bot. */

import type {
  BotWebsite,
  BotWebsiteView,
  SignInAnswer,
  SignInStep,
} from "@slyng/types";
import { withConfirm } from "../confirm.svelte";
import { idpJson } from "../idp-fetch.js";

const send = <T>(path: string, method: string, body: unknown = {}) =>
  idpJson<T>(path, { method, body: JSON.stringify(body) });

export const signInStep = (query: string, signedIn: boolean) =>
  send<SignInStep>(`/sign-in/${signedIn ? "ask" : "signed-out"}`, "POST", {
    query,
  });
export const answerSignIn = (answer: SignInAnswer) =>
  send<SignInStep>("/sign-in/answer", "POST", answer);

const website = (did: string) => `/bots/${encodeURIComponent(did)}/website`;
export const getWebsite = (did: string) =>
  idpJson<BotWebsiteView>(website(did));
export const saveWebsite = (did: string, input: BotWebsite) =>
  send<BotWebsiteView>(website(did), "PUT", input);
export const removeWebsite = (did: string) =>
  idpJson<BotWebsiteView>(website(did), { method: "DELETE" });
export const addWebsiteSecret = (did: string) =>
  withConfirm((confirm) =>
    send<{ secret: string }>(`${website(did)}/secrets`, "POST", confirm),
  );
export const removeWebsiteSecret = (did: string, id: string) =>
  idpJson<BotWebsiteView>(`${website(did)}/secrets/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
