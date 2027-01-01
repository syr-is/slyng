import {
  ButtonBuilder,
  Client,
  CommandBuilder,
  EmbedBuilder,
  RowBuilder,
  SelectBuilder,
} from "@slyng/bot";
import { Broadcast } from "@slyng/bot/voice";
import { loadChannels, pick, search, suggest } from "./channels.js";

const { SLYNG_TOKEN, SLYNG_URL, PLAYLIST } = process.env;
const ALLOW_LOCAL = process.env.ALLOW_LOCAL === "1";
const ALLOW_ANY_URL = process.env.ALLOW_ANY_URL === "1";
const BITRATE = Number(process.env.BITRATE) || 2_500_000;
if (!SLYNG_TOKEN || !SLYNG_URL || !PLAYLIST) {
  console.error(
    "Copy .env.example to .env and fill in SLYNG_TOKEN, SLYNG_URL and PLAYLIST.",
  );
  process.exit(1);
}

/** A menu holds this many. */
const PAGE = 25;
/** Leave this long after the last person did. */
const ALONE_MS = 30_000;

const channels = await loadChannels(PLAYLIST);
console.log(`${channels.length} channels in the list`);

const client = new Client({ url: SLYNG_URL });

/** The calls we are in, by the ID of their voice channel. */
const rooms = new Map();
/** The same while joining, so that two people at once don't make us join twice. */
const joining = new Map();
/**
 * What is on, by address. Voice channels that want the same thing share it, so
 * it is opened and encoded once.
 */
const programmes = new Map();

// ── What people see ──────────────────────────────────────────────────────

const cut = (text, length) =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

function panel(room) {
  const { title, logo } = room;
  const { tv } = room.programme;
  const paused = room.call.playerState === "paused";
  const embed = new EmbedBuilder()
    .setTitle(cut(title, 200))
    .setDescription(
      `${paused ? "Paused" : "Playing"} in ${room.voice.name}, volume ${Math.round(tv.volume * 100)}%`,
    );
  if (/^https?:\/\//.test(logo) && URL.canParse(logo)) embed.setThumbnail(logo);
  const button = (id, label, style = "secondary") =>
    new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
  return {
    content: "",
    embeds: [embed],
    components: [
      new RowBuilder(
        paused
          ? button("resume", "Resume", "primary")
          : button("pause", "Pause"),
        button("quieter", "Volume −"),
        button("louder", "Volume +"),
        button("stop", "Stop", "danger"),
      ),
    ],
  };
}

/** One page of the list, as a menu. What was searched for travels in the buttons. */
function listPage(text, page) {
  const found = search(channels, text);
  if (!found.length)
    return { content: "No channel by that name.", embeds: [], components: [] };
  const pages = Math.ceil(found.length / PAGE);
  const at = Math.min(Math.max(0, page), pages - 1);
  const menu = new SelectBuilder()
    .setCustomId("channel")
    .setPlaceholder("Pick a channel")
    .addOptions(
      ...found
        .slice(at * PAGE, (at + 1) * PAGE)
        .map(({ index, name, group }) => ({
          label: cut(name, 80),
          value: String(index),
          ...(group && { description: cut(group, 80) }),
        })),
    );
  const turn = (to, label) =>
    new ButtonBuilder()
      .setCustomId(`page:${to}:${text}`)
      .setLabel(label)
      .setStyle("secondary")
      .setDisabled(to < 0 || to >= pages);
  return {
    content: `${found.length} channels, page ${at + 1} of ${pages}`,
    embeds: [],
    components: [
      new RowBuilder(menu),
      ...(pages > 1
        ? [new RowBuilder(turn(at - 1, "Back"), turn(at + 1, "More"))]
        : []),
    ],
  };
}

const PROBLEMS = {
  ffmpeg_missing: "ffmpeg isn't installed on the computer I run on.",
  source_refused: "I'm not allowed to play that address.",
  source_failed: "That channel doesn't work right now.",
  stopped: "Something else was put on.",
  left: "I'm not in the call anymore.",
  too_many_calls: "I'm in too many calls already.",
};

/** For things to tell the person, as opposed to things that went wrong here. */
class Sorry extends Error {}

function explain(error) {
  if (error instanceof Sorry) return error.message;
  // The details are for whoever runs this bot.
  console.error(error);
  return PROBLEMS[error.code] ?? "That didn't work.";
}

// ── Joining, playing, leaving ────────────────────────────────────────────

/** The voice channel this person is in, on the server they are asking from. */
function voiceOf(interaction) {
  const state = client.voiceStates.get(interaction.userId);
  if (!state?.channelId || state.serverId !== interaction.serverId) {
    throw new Sorry("Join a voice channel first.");
  }
  return state.channel;
}

/** The call this person is in with us. Only those who hear it may change it. */
function roomOf(interaction) {
  const here = [...rooms.values()].filter(
    (room) => room.voice.serverId === interaction.serverId && room.programme,
  );
  if (!here.length) throw new Sorry("Nothing is on.");
  const { channelId } = client.voiceStates.get(interaction.userId) ?? {};
  const room = here.find(({ voice }) => voice.id === channelId);
  if (!room) throw new Sorry("Only people in the call can do that.");
  return room;
}

/** Shows the screen symbol next to our name while there is a picture. */
function share(room, hasScreen) {
  if (rooms.get(room.voice.id) === room)
    client.setVoiceState({ channelId: room.voice.id, hasScreen });
}

async function enter(voice) {
  const call = await voice.join();
  const room = { voice, call, programme: null, title: "", logo: "" };
  rooms.set(voice.id, room);
  call.once("closed", () => {
    clearTimeout(room.alone);
    if (rooms.get(voice.id) === room) rooms.delete(voice.id);
  });
  leaveIfAlone(room);
  return room;
}

/** Joins, unless we are there or on the way. */
function roomIn(voice) {
  const { id } = voice;
  if (rooms.has(id)) return rooms.get(id);
  if (!joining.has(id))
    joining.set(
      id,
      enter(voice).finally(() => joining.delete(id)),
    );
  return joining.get(id);
}

function leaveIfAlone(room) {
  const people = room.voice.voiceStates.filter(
    (s) => s.userId !== client.user.id && !s.user.bot,
  );
  if (people.size) {
    clearTimeout(room.alone);
    room.alone = undefined;
  } else {
    room.alone ??= setTimeout(() => room.call.leave(), ALONE_MS);
  }
}

/** What is on at this address, or puts it on. */
function tune(url, trusted) {
  const key = `${trusted}:${url}`;
  const known = programmes.get(key);
  // One that somebody paused is theirs alone.
  if (known && known.tv.state !== "paused") return known;

  const tv = new Broadcast();
  const programme = { tv, ready: null };
  programmes.set(key, programme);
  const forget = () => {
    if (programmes.get(key) === programme) programmes.delete(key);
  };
  const watching = () =>
    [...rooms.values()].filter((room) => room.programme === programme);
  tv.on("playing", () => watching().forEach((room) => share(room, true)));
  tv.on("ended", () => {
    forget();
    for (const room of watching()) room.call.leave();
  });
  tv.on("error", (error) => {
    forget();
    const problem = explain(error);
    for (const room of watching()) {
      share(room, false);
      room.voice
        .send(cut(`${room.title}: ${problem}`, 500))
        .catch(console.error);
    }
  });
  // The library leaves it running without viewers. This bot has no use for that.
  tv.on("detached", () => {
    if (tv.calls.length) return;
    forget();
    tv.stop().catch(console.error);
  });
  programme.start = () =>
    (programme.ready ??= tv
      .play(url, { allowLocal: trusted && ALLOW_LOCAL, bitrate: BITRATE })
      .catch((error) => {
        forget();
        throw error;
      }));
  return programme;
}

/** Answers with the controls once it plays. The interaction is deferred already. */
async function play(interaction, { name, url, logo = "" }, trusted) {
  const room = await roomIn(voiceOf(interaction));
  const programme = tune(url, trusted);
  Object.assign(room, { title: name, logo, programme });
  const isOn = () =>
    rooms.get(room.voice.id) === room && room.programme === programme;
  try {
    programme.tv.attach(room.call);
    // Also if it was paused here.
    room.call.resume();
    await programme.start();
  } catch (error) {
    // Don't sit there in silence, unless someone else put something on.
    if (isOn()) room.call.leave();
    throw error;
  }
  if (!isOn()) return interaction.editReply(PROBLEMS.stopped);
  share(room, true);
  await interaction.editReply(panel(room));
}

// ── Commands and buttons ─────────────────────────────────────────────────

const commands = [
  new CommandBuilder()
    .setName("channels")
    .setDescription("Look through the channels")
    .addStringOption((o) =>
      o.setName("search").setDescription("Part of a name or group"),
    ),
  new CommandBuilder()
    .setName("play")
    .setDescription("Play a channel in your voice channel")
    .addStringOption((o) =>
      o
        .setName("channel")
        .setDescription(
          ALLOW_ANY_URL ? "A channel, or a web address" : "A channel",
        )
        .setRequired()
        .setAutocomplete(),
    ),
  new CommandBuilder()
    .setName("stop")
    .setDescription("Stop and leave the call"),
  new CommandBuilder().setName("pause").setDescription("Pause, or go on"),
  new CommandBuilder()
    .setName("volume")
    .setDescription("Set the volume")
    .addIntegerOption((o) =>
      o
        .setName("percent")
        .setDescription("100 is normal")
        .setRequired()
        .setMinValue(0)
        .setMaxValue(200),
    ),
].map((command) => command.setDirectMessages(false));

const COMMANDS = {
  async channels(interaction) {
    const text = (interaction.options.getString("search") ?? "").slice(0, 60);
    await interaction.reply({ ...listPage(text, 0), ephemeral: true });
  },
  async play(interaction) {
    const text = interaction.options.getString("channel", true).trim();
    voiceOf(interaction);
    const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
    if (address && !ALLOW_ANY_URL)
      throw new Sorry("I only play the channels in my list.");
    const channel = address
      ? { name: "A stream", url: text }
      : pick(channels, text);
    if (!channel) throw new Sorry("No channel by that name. Try /channels.");
    await interaction.deferReply();
    await play(interaction, channel, !address);
  },
  async stop(interaction) {
    roomOf(interaction).call.leave();
    await interaction.reply("Stopped.");
  },
  async pause(interaction) {
    const room = roomOf(interaction);
    togglePause(room);
    await interaction.reply(panel(room));
  },
  async volume(interaction) {
    const room = roomOf(interaction);
    setVolume(room, interaction.options.getInteger("percent", true) / 100);
    await interaction.reply(panel(room));
  },
};

/** Others who watch the same thing don't notice. */
function togglePause({ call, programme: { tv } }) {
  if (tv.state === "idle") throw new Sorry("Nothing is on.");
  if (call.playerState === "paused") {
    tv.resume();
    call.resume();
  } else if (tv.calls.length === 1) {
    // A recording then goes on where it was.
    tv.pause();
  } else {
    call.pause();
  }
}

/** The sound is encoded once, so its volume is the same everywhere. */
function setVolume({ programme: { tv } }, level) {
  if (tv.calls.length > 1)
    throw new Sorry(
      "Another voice channel watches this too, so I can't change the volume.",
    );
  tv.setVolume(Math.min(2, Math.max(0, Math.round(level * 100) / 100)));
}

async function pressed(interaction) {
  const [id, page, ...rest] = interaction.customId.split(":");
  if (id === "page")
    return interaction.update(listPage(rest.join(":"), Number(page)));
  if (id === "channel") {
    const channel = channels[Number(interaction.values[0])];
    if (!channel)
      throw new Sorry("That list is out of date. Use /channels again.");
    voiceOf(interaction);
    await interaction.deferReply();
    return play(interaction, channel, true);
  }
  const room = roomOf(interaction);
  if (id === "stop") {
    room.call.leave();
    return interaction.update({
      content: `Stopped ${cut(room.title, 200)}.`,
      embeds: [],
      components: [],
    });
  }
  if (id === "pause" || id === "resume") {
    // Someone else may have been quicker.
    if ((id === "resume") === (room.call.playerState === "paused"))
      togglePause(room);
  }
  const { volume } = room.programme.tv;
  if (id === "quieter") setVolume(room, volume - 0.1);
  if (id === "louder") setVolume(room, volume + 0.1);
  return interaction.update(panel(room));
}

client.on("interactionCreate", async (interaction) => {
  if (interaction.isAutocomplete()) {
    await interaction
      .respond(suggest(channels, interaction.focused.value, PAGE))
      .catch(console.error);
    return;
  }
  if (!interaction.isRepliable()) return;
  try {
    if (interaction.isCommand())
      await COMMANDS[interaction.commandName]?.(interaction);
    else if (interaction.isComponent()) await pressed(interaction);
  } catch (error) {
    const content = explain(error);
    const answer = interaction.deferred
      ? interaction.editReply({ content, embeds: [], components: [] })
      : interaction.reply({ content, ephemeral: true });
    await answer.catch(console.error);
  }
});

client.on("voiceStateUpdate", () => rooms.forEach(leaveIfAlone));
client.on("error", console.error);
client.on("ready", async () => {
  await client.commands.set(commands).catch(console.error);
  console.log(`Here as ${client.user.name}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    for (const { call } of rooms.values()) call.leave();
    client.destroy();
    // Enough for the goodbyes to get out.
    setTimeout(() => process.exit(0), 500);
  });
}

await client.login(SLYNG_TOKEN);
