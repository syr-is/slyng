import { idpJson } from "../idp-fetch";

/** Mute or deafen someone in every call of a server, or undo it. */
export async function setVoiceLimit(
  serverId: string,
  userId: string,
  limit: "mute" | "deafen",
  on: boolean,
): Promise<void> {
  await idpJson(
    `/servers/${encodeURIComponent(serverId)}/members/${encodeURIComponent(userId)}/${limit}`,
    { method: on ? "PUT" : "DELETE" },
  );
}
