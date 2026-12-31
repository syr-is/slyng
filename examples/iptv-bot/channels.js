/** The list of channels: loading it and finding things in it. */

import { readFile } from "node:fs/promises";
import { parsePlaylist } from "@slyng/bot/voice";

/** Without accents and capitals, so that "tele" finds "Télé". */
const plain = (text) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export async function loadChannels(source) {
  const remote = /^https?:/i.test(source);
  const entries = await parsePlaylist(
    // The first line says that a file is a list, even if it is a single address.
    remote ? source : `#EXTM3U\n${await readFile(source, "utf8")}`,
    // You chose the address of the list yourself, in .env.
    { allowLocal: true },
  );
  return entries.map((entry, index) => ({
    ...entry,
    index,
    key: plain(`${entry.name} ${entry.group}`),
  }));
}

/** Every word has to be in the name or the group. Names that start with it come first. */
export function search(channels, text = "") {
  const wanted = plain(text).trim();
  if (!wanted) return channels;
  const words = wanted.split(/\s+/);
  const found = channels.filter(({ key }) =>
    words.every((word) => key.includes(word)),
  );
  const first = found.filter(({ key }) => key.startsWith(wanted));
  return [...first, ...found.filter(({ key }) => !key.startsWith(wanted))];
}

/** Suggestions while someone types. Names that aren't enough to go by get a number. */
export function suggest(channels, text, count) {
  return search(channels, text)
    .slice(0, count)
    .map(({ name, group, index }) => {
      const same = channels.some((c) => c.name === name && c.index !== index);
      const label = same && group ? `${name} (${group})` : name;
      return {
        name: label.slice(0, 100),
        value: same || name.length > 100 ? `#${index}` : name,
      };
    });
}

/** What someone typed or picked: a number from `suggest`, the exact name, or the best match. */
export function pick(channels, text) {
  const number = /^#(\d+)$/.exec(text.trim())?.[1];
  if (number && channels[number]) return channels[number];
  const wanted = plain(text).trim();
  return (
    channels.find(({ name }) => plain(name).trim() === wanted) ??
    search(channels, text)[0]
  );
}
