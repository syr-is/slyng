import {
  ButtonBuilder,
  Client,
  CommandBuilder,
  EmbedBuilder,
  RowBuilder,
  SelectBuilder,
} from "@slyng/bot";
import { Player } from "@slyng/bot/voice";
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

/** The call we are in, with its player. A bot can only be in one at a time. */
let room = null;
/** Set while joining, so that two people at once don't make us join twice. */
let joining = null;

// ── What people see ──────────────────────────────────────────────────────

const cut = (text, length) =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

function panel() {
  const { player, title, logo } = room;
  const paused = player.state === "paused";
  const embed = new EmbedBuilder()
    .setTitle(cut(title, 200))
    .setDescription(
      `${paused ? "Paused" : "Playing"} in ${room.voice.name}, volume ${Math.round(player.volume * 100)}%`,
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

/** Only those who hear it may change it. */
function requireControl(interaction) {
  if (!room) throw new Sorry("Nothing is on.");
  if (client.voiceStates.get(interaction.userId)?.channelId !== room.voice.id) {
    throw new Sorry("Only people in the call can do that.");
  }
}

async function enter(voice) {
  const call = await voice.join();
  const player = new Player(call);
  const here = { voice, call, player, title: "", logo: "" };
  room = here;
  // Shows the screen symbol next to our name while there is a picture.
  const share = (hasScreen) => {
    if (room === here) client.setVoiceState({ channelId: voice.id, hasScreen });
  };
  player.on("playing", () => share(true));
  player.on("ended", () => leave());
  player.on("error", async (error) => {
    const text = `${here.title}: ${explain(error)}`;
    share(false);
    await voice.send(cut(text, 500)).catch(console.error);
  });
  call.once("closed", () => {
    clearTimeout(here.alone);
    if (room === here) room = null;
  });
  leaveIfAlone();
}

function leave() {
  room?.call.leave();
}

function leaveIfAlone() {
  if (!room) return;
  const here = room;
  const people = here.voice.voiceStates.filter(
    (s) => s.userId !== client.user.id && !s.user.bot,
  );
  if (people.size) {
    clearTimeout(here.alone);
    here.alone = undefined;
  } else {
    here.alone ??= setTimeout(() => room === here && leave(), ALONE_MS);
  }
}

/** Answers with the controls once it plays. The interaction is deferred already. */
async function play(interaction, { name, url, logo = "" }, trusted) {
  const voice = voiceOf(interaction);
  // More than one may be waiting, and the first of them joins.
  while (joining) await joining.catch(() => {});
  if (room) {
    if (room.voice.id !== voice.id)
      throw new Sorry("I'm already playing in another channel.");
  } else {
    joining = enter(voice).finally(() => (joining = null));
    await joining;
  }
  const here = room;
  if (!here) throw new Sorry("I couldn't stay in the call.");
  Object.assign(here, { title: name, logo });
  try {
    await here.player.play(url, {
      allowLocal: trusted && ALLOW_LOCAL,
      bitrate: BITRATE,
    });
  } catch (error) {
    // Don't sit there in silence, unless someone else put something on.
    if (error.code !== "stopped") here.call.leave();
    throw error;
  }
  if (room === here) await interaction.editReply(panel());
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
    requireControl(interaction);
    leave();
    await interaction.reply("Stopped.");
  },
  async pause(interaction) {
    requireControl(interaction);
    togglePause();
    await interaction.reply(panel());
  },
  async volume(interaction) {
    requireControl(interaction);
    room.player.setVolume(
      interaction.options.getInteger("percent", true) / 100,
    );
    await interaction.reply(panel());
  },
};

function togglePause() {
  const { player } = room;
  if (player.state === "idle") throw new Sorry("Nothing is on.");
  if (player.state === "paused") player.resume();
  else player.pause();
}

function changeVolume(by) {
  const { player } = room;
  player.setVolume(
    Math.min(2, Math.max(0, Math.round((player.volume + by) * 10) / 10)),
  );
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
  requireControl(interaction);
  if (id === "stop") {
    const { title } = room;
    leave();
    return interaction.update({
      content: `Stopped ${cut(title, 200)}.`,
      embeds: [],
      components: [],
    });
  }
  if (id === "pause" || id === "resume") {
    // Someone else may have been quicker.
    if ((id === "resume") === (room.player.state === "paused")) togglePause();
  }
  if (id === "quieter") changeVolume(-0.1);
  if (id === "louder") changeVolume(0.1);
  return interaction.update(panel());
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

client.on("voiceStateUpdate", leaveIfAlone);
client.on("error", console.error);
client.on("ready", async () => {
  await client.commands.set(commands).catch(console.error);
  console.log(`Here as ${client.user.name}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    leave();
    client.destroy();
    // Enough for the goodbyes to get out.
    setTimeout(() => process.exit(0), 500);
  });
}

await client.login(SLYNG_TOKEN);
