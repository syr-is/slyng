import {
  PRIVATE_MESSAGE,
  WsOp,
  type Thread,
  type Poll,
  type PollResults,
} from "@slyng/types";
import type { EncryptedContent, Message } from "@slyng/client";
import { api } from "../api";
import { idpJson, RequestError } from "../idp-fetch.js";
import { onWsEvent } from "./ws.svelte";
import { getAuth } from "./auth.svelte";
import { getPerms } from "./perms.svelte";
import { normalizeMessage } from "./normalize";
import {
  onSecurityChange,
  openMessageRow,
  openMessageRows,
  type Unreadable,
} from "../encryption/conversation-security.svelte";
import { followIds } from "../utils/rename-id";

/**
 * Per-channel message cache with real-time updates.
 */

interface Attachment {
  url: string;
  /** Opens an encrypted file. */
  key?: string;
  filename: string;
  mime_type: string;
  size: number;
  width?: number;
  height?: number;
}

export type Embed = NonNullable<Message["embeds"]>[number];
export type ComponentRow = NonNullable<Message["components"]>[number];
export type Component = ComponentRow["components"][number];

interface Reaction {
  value: string;
  count: number;
  me: boolean;
  kind?: string;
  image_url?: string;
}

export interface MessageData {
  id: string;
  channel_id: string;
  sender_id: string;
  sender_instance_url?: string;
  /** The bot that sent it for them. */
  via_bot?: string;
  content: string;
  /** As the server has it. What it says is in the other fields once opened. */
  encrypted?: EncryptedContent;
  /** Set when it couldn't be opened. */
  unreadable?: Unreadable;
  /** When its sender says it was written. Only on encrypted messages. */
  written_at?: string;
  type: string;
  created_at: string;
  edited_at?: string;
  reply_to?: string[] | string;
  pinned?: boolean;
  deleted?: boolean;
  deleted_at?: string;
  deleted_by?: string;
  attachments?: Attachment[];
  embeds?: Embed[];
  /** Buttons and menus. Only on messages from bots. */
  components?: ComponentRow[];
  /** The command it's the answer to. */
  interaction?: Message["interaction"];
  /** Only you can see it. Never stored. */
  ephemeral?: boolean;
  reactions?: Reaction[];
  poll?: Poll;
  /** The thread that was started from it. */
  thread?: Thread;
  poll_results?: PollResults;
  /** Options the current user picked. */
  poll_mine?: string[];
  signature?: string;
  signer_did?: string;
  /** The signature behind it. */
  action_id?: string;
  [key: string]: unknown;
}

const channelMessages = new Map<string, MessageData[]>();
let currentChannelId = $state<string | null>(null);
let messages = $state<MessageData[]>([]);

/**
 * What's on screen is an older part of the channel, with a gap up to now. New
 * messages wait for the reader to get there, or they'd look like the next ones.
 */
let behind = $state(false);

/** Private answers from bots by channel. Kept apart, so they never count as history. */
const privateMessages = new Map<string, MessageData[]>();
const MAX_PRIVATE = 50;
/** The first message of the channel on screen is loaded, or there is none. */
let atStart = false;

/** What's on screen: the channel's messages with the private ones in their place. */
function show(channelId: string) {
  if (channelId !== currentChannelId) return;
  const stored = channelMessages.get(channelId) ?? [];
  const since = atStart
    ? -Infinity
    : stored.length
      ? Date.parse(stored[0].created_at)
      : Infinity;
  // Older ones wait for their page: the first message is where that one ends.
  const mine = (privateMessages.get(channelId) ?? []).filter(
    (m) => Date.parse(m.created_at) >= since,
  );
  messages = mine.length
    ? [...stored, ...mine].sort(
        (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
      )
    : [...stored];
}

export function putPrivateMessage(msg: MessageData) {
  const before = privateMessages.get(msg.channel_id) ?? [];
  const known = before.some((m) => m.id === msg.id);
  const next = known
    ? before.map((m) => (m.id === msg.id ? msg : m))
    : [...before, msg];
  privateMessages.set(msg.channel_id, next.slice(-MAX_PRIVATE));
  show(msg.channel_id);
}

export function removePrivateMessage(channelId: string, id: string) {
  const left = privateMessages.get(channelId)?.filter((m) => m.id !== id);
  if (left) privateMessages.set(channelId, left);
  show(channelId);
}

export function getMessages() {
  return {
    get list() {
      return messages;
    },
    get channelId() {
      return currentChannelId;
    },
    /** Newer messages than these are left out. */
    get behind() {
      return behind;
    },
    /** Look up a message by id in the currently-loaded channel. */
    find(id: string): MessageData | undefined {
      return messages.find((m) => m.id === id);
    },
  };
}

export function setCurrentChannel(
  channelId: string,
  initial: (Message | MessageData)[] = [],
  /** False while the first page is still on its way, so an empty one says nothing yet. */
  loaded = true,
  /** True when there are newer messages that aren't in here. */
  gap = false,
) {
  behind = gap;
  currentChannelId = channelId;
  // Normalize at the boundary: `initial` may be raw tsify `Message[]` from
  // the API or already-normalized `MessageData[]` (the pagination merge).
  // normalizeMessage is idempotent, so both are safe.
  const stored = initial
    .filter((m) => !m.id.startsWith(PRIVATE_MESSAGE))
    .map(normalizeMessage);
  channelMessages.set(channelId, stored);
  atStart = loaded && stored.length < PAGE;
  show(channelId);
}

/**
 * Wipe the reactive view (currentChannelId + messages) without flushing the
 * per-channel cache. Called when the user switches servers so the message
 * pane can't briefly paint the old server's channel during the route
 * transition (channel-page's initial render reads `messageStore.list`
 * before its `$effect` runs `loadChannel` → `setCurrentChannel(new, [])`).
 *
 * `channelMessages` (the cache map) stays intact — revisiting a channel
 * still reuses what's in the Map until `loadChannel` overwrites it.
 */
export function clearMessages() {
  currentChannelId = null;
  messages = [];
}

export function addMessage(msg: Message | MessageData) {
  const m = normalizeMessage(msg);
  const channelMsgs = channelMessages.get(m.channel_id);
  if (!channelMsgs || (behind && m.channel_id === currentChannelId)) return;
  // Dedupe — sender adds locally then WS broadcast also fires
  if (channelMsgs.some((x) => x.id === m.id)) return;
  const newest = channelMsgs.at(-1);
  channelMsgs.push(m);
  if (newest && Date.parse(newest.created_at) > Date.parse(m.created_at)) {
    channelMsgs.sort(
      (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
    );
  }
  show(m.channel_id);
}

// Listen for WS events
onWsEvent(WsOp.MESSAGE_CREATE, (data) =>
  whenOpen(data as MessageData, addMessage),
);

let opening: Promise<unknown> = Promise.resolve();

/** Encrypted messages take a moment to open; this keeps them in order. */
function whenOpen(message: MessageData, apply: (opened: MessageData) => void) {
  if (!message.encrypted) return apply(message);
  if (!channelMessages.has(message.channel_id)) return;
  opening = opening
    .then(async () => apply(await openMessageRow(message)))
    .catch((err) => console.warn("[messages]", err));
}

const PAGE = 50;
/** Pages to go back for what was missed. After a longer absence there is a gap. */
const MAX_PAGES = 20;

/**
 * Adds what was sent before the server began passing messages on to us: while
 * the conversation was loading, or while the connection was down.
 */
async function catchUp(channelId: string) {
  const known = new Set(channelMessages.get(channelId)?.map((m) => m.id));
  const missed: Message[] = [];
  let before: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await api.channels.messages(channelId, {
      before,
      limit: PAGE,
      include_deleted: getPerms().canViewRemovedMessages,
    });
    missed.push(...page.filter((m) => !known.has(m.id)));
    // Nothing on screen to connect to, so the latest page is all we need.
    if (!known.size || page.length < PAGE || page.some((m) => known.has(m.id)))
      break;
    before = page[0].created_at;
  }
  missed.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  for (const message of missed) whenOpen(normalizeMessage(message), addMessage);
}

onWsEvent(WsOp.SUBSCRIBED, (data) => {
  const { channel_ids } = data as { channel_ids: string[] };
  if (!currentChannelId || behind || !channel_ids.includes(currentChannelId))
    return;
  catchUp(currentChannelId).catch((err) => console.warn("[messages]", err));
});

/** A page on one side of a message or time, oldest first. */
function fetchBeside(
  channelId: string,
  side: "before" | "after",
  at: string,
  limit: number,
) {
  const query = new URLSearchParams({ [side]: at, limit: String(limit) });
  if (getPerms().canViewRemovedMessages) query.set("include_deleted", "true");
  return idpJson<Message[]>(
    `/channels/${encodeURIComponent(channelId)}/messages?${query}`,
  );
}

/**
 * Shows the part of the channel around this message. Null if the message is
 * gone; otherwise whether there are older ones than those on screen.
 */
export async function showAround(
  channelId: string,
  id: string,
): Promise<{ older: boolean } | null> {
  const half = PAGE / 2;
  const before = await fetchBeside(channelId, "before", id, half).catch(
    (err) => {
      if (err instanceof RequestError && err.status === 404) return null;
      throw err;
    },
  );
  if (!before) return null;
  // From the one before it on, so that the message itself is in there too.
  const from = before.at(-1)?.id ?? new Date(0).toISOString();
  const after = await fetchBeside(channelId, "after", from, half);
  if (!after.some((m) => m.id === id)) return null;
  const list = await openMessageRows([...before, ...after]);
  const older = before.length === half;
  if (channelId !== currentChannelId) return { older };
  const gap = after.length === half;
  setCurrentChannel(channelId, list, true, gap);
  atStart = !older;
  show(channelId);
  if (!gap) await catchUp(channelId);
  return { older };
}

/** The page after the last message on screen. */
export async function loadNewer(channelId: string): Promise<void> {
  const last = channelMessages.get(channelId)?.at(-1);
  if (!last || !behind) return;
  const page = await openMessageRows(
    await fetchBeside(channelId, "after", last.id, PAGE),
  );
  if (channelId !== currentChannelId || !behind) return;
  const now = channelMessages.get(channelId) ?? [];
  const known = new Set(now.map((m) => m.id));
  // Something else took the place of what this page belongs after.
  if (!known.has(last.id)) return;
  const start = atStart;
  const gap = page.length === PAGE;
  setCurrentChannel(
    channelId,
    [...now, ...page.filter((m) => !known.has(m.id))],
    true,
    gap,
  );
  atStart = start;
  show(channelId);
  // What was sent while that page was on its way.
  if (!gap) await catchUp(channelId);
}

onSecurityChange((channelId) => {
  for (const message of channelMessages.get(channelId) ?? []) {
    if (message.unreadable) whenOpen(message, updateMessage);
  }
});

onWsEvent(WsOp.MESSAGE_UPDATE, (data) =>
  whenOpen(data as MessageData, updateMessage),
);

export function updateMessage(msg: MessageData) {
  const channelMsgs = channelMessages.get(msg.channel_id);
  if (!channelMsgs) return;
  const idx = channelMsgs.findIndex((m) => m.id === msg.id);
  if (idx < 0) return;
  // What was encrypted can't turn into something the server wrote.
  if (channelMsgs[idx].encrypted && !msg.encrypted) return;

  // `deleted: true` is our soft-delete signal. Block 13:
  //   - Non-privileged viewers (no VIEW_REMOVED_MESSAGES): DROP the row
  //     entirely. Their timeline stays seamless, as if the message never
  //     existed. Replies that referenced it fall back to the "Message
  //     deleted" tombstone client-side.
  //   - Privileged viewers: keep the row, patch in whatever the broadcast
  //     carried (mask on the main channel broadcast; full content on the
  //     un-masked emitToUser follow-up that lands a beat later).
  if ((msg as any).deleted) {
    const perms = getPerms();
    if (!perms.canViewRemovedMessages) {
      channelMsgs.splice(idx, 1);
      show(msg.channel_id);
      return;
    }
    // Privileged path: trust payload content when present (un-masked
    // follow-up) and fall back to masked fields otherwise.
    const hasContent =
      typeof msg.content === "string" && msg.content.length > 0;
    const hasAttachments =
      Array.isArray((msg as any).attachments) &&
      (msg as any).attachments.length > 0;
    if (hasContent || hasAttachments) {
      channelMsgs[idx] = { ...channelMsgs[idx], ...msg };
    } else {
      channelMsgs[idx] = {
        ...channelMsgs[idx],
        ...msg,
        content: channelMsgs[idx].content,
        attachments: channelMsgs[idx].attachments,
        embeds: channelMsgs[idx].embeds,
        reactions: channelMsgs[idx].reactions,
      };
    }
  } else {
    // A whole message without buttons had them taken away. The same goes for its signature.
    const bare = msg.sender_id
      ? { components: undefined, action_id: undefined, via_bot: undefined }
      : {};
    channelMsgs[idx] = { ...channelMsgs[idx], ...bare, ...msg };
  }
  show(msg.channel_id);
}

onWsEvent(WsOp.MESSAGE_DELETE, (data) => {
  const { id, channel_id } = data as { id: string; channel_id: string };
  const channelMsgs = channelMessages.get(channel_id);
  if (channelMsgs) {
    const idx = channelMsgs.findIndex((m) => m.id === id);
    if (idx >= 0) {
      channelMsgs.splice(idx, 1);
      show(channel_id);
    }
  }
});

function patchPinned(channelId: string, messageId: string, pinned: boolean) {
  const channelMsgs = channelMessages.get(channelId);
  if (!channelMsgs) return;
  const idx = channelMsgs.findIndex((m) => m.id === messageId);
  if (idx < 0) return;
  channelMsgs[idx] = { ...channelMsgs[idx], pinned };
  show(channelId);
}

onWsEvent(WsOp.PIN_ADD, (data) => {
  const { message_id, channel_id } = data as {
    message_id: string;
    channel_id: string;
  };
  patchPinned(channel_id, message_id, true);
});

onWsEvent(WsOp.PIN_REMOVE, (data) => {
  const { message_id, channel_id } = data as {
    message_id: string;
    channel_id: string;
  };
  patchPinned(channel_id, message_id, false);
});

interface ReactionEvent {
  channel_id: string;
  message_id: string;
  user_id: string;
  value: string;
  kind?: string;
  image_url?: string;
}

/**
 * Apply one person's reaction to a message's summary. `me` guards against
 * counting yourself twice when the event overlaps a fresh page load.
 */
export function applyReaction(
  list: Reaction[],
  event: Omit<ReactionEvent, "channel_id" | "message_id" | "user_id">,
  mine: boolean,
  added: boolean,
): Reaction[] {
  const current = list.find((r) => r.value === event.value);
  if (added) {
    if (!current) {
      const { value, kind, image_url } = event;
      return [...list, { value, kind, image_url, count: 1, me: mine }];
    }
    if (mine && current.me) return list;
    return list.map((r) =>
      r === current ? { ...r, count: r.count + 1, me: r.me || mine } : r,
    );
  }
  if (!current || (mine && !current.me)) return list;
  if (current.count <= 1) return list.filter((r) => r !== current);
  return list.map((r) =>
    r === current ? { ...r, count: r.count - 1, me: mine ? false : r.me } : r,
  );
}

function patchMessage(
  channelId: string,
  messageId: string,
  change: (message: MessageData) => Partial<MessageData>,
) {
  const channelMsgs = channelMessages.get(channelId);
  const idx = channelMsgs?.findIndex((m) => m.id === messageId) ?? -1;
  if (!channelMsgs || idx < 0) return;
  channelMsgs[idx] = { ...channelMsgs[idx], ...change(channelMsgs[idx]) };
  show(channelId);
}

onWsEvent(WsOp.THREAD_UPDATE, (data) => {
  const { thread } = data as { thread: Thread };
  if (thread.root_message_id) {
    patchMessage(thread.parent_id, thread.root_message_id, () => ({ thread }));
  }
});

onWsEvent(WsOp.CHANNEL_DELETE, (data) => {
  const { id } = data as { id: string };
  const root = messages.find((m) => m.thread?.id === id);
  if (root)
    patchMessage(root.channel_id, root.id, () => ({ thread: undefined }));
});

export function applyOwnReaction(
  channelId: string,
  messageId: string,
  reaction: Pick<Reaction, "value" | "kind" | "image_url">,
  added: boolean,
) {
  patchMessage(channelId, messageId, (m) => ({
    reactions: applyReaction(m.reactions ?? [], reaction, true, added),
  }));
}

function onReaction(data: unknown, added: boolean) {
  const event = data as ReactionEvent;
  const mine = event.user_id === getAuth().identity?.did;
  patchMessage(event.channel_id, event.message_id, (m) => ({
    reactions: applyReaction(m.reactions ?? [], event, mine, added),
  }));
}

onWsEvent(WsOp.REACTION_ADD, (data) => onReaction(data, true));
onWsEvent(WsOp.REACTION_REMOVE, (data) => onReaction(data, false));

interface PollEvent {
  channel_id: string;
  message_id: string;
  poll_results?: PollResults;
  poll_mine?: string[];
  /** Set when the poll was ended early. */
  ends_at?: string;
}

export function applyPoll(event: PollEvent) {
  patchMessage(event.channel_id, event.message_id, (m) => ({
    ...(event.poll_results ? { poll_results: event.poll_results } : {}),
    ...(event.poll_mine ? { poll_mine: event.poll_mine } : {}),
    ...(event.ends_at && m.poll
      ? { poll: { ...m.poll, ends_at: event.ends_at } }
      : {}),
  }));
}

onWsEvent(WsOp.POLL_UPDATE, (data) => applyPoll(data as PollEvent));

followIds(() => [channelMessages, privateMessages, messages]);
