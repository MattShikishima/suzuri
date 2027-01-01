import {
  ActionRowBuilder,
  ApplicationIntegrationType,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  Status,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Interaction,
} from 'discord.js';
import {
  describeGoal,
  describeRules,
  EXTRA_SECONDS,
  LEAST_SECONDS,
  MOST_SECONDS,
  MOST_TO_WIN,
} from '../shared/protocol.ts';
import type { Summary } from './game.ts';
import type { Backups } from './backups.ts';
import { answerMyData, myDataCommand } from './mydata.ts';
import type { Identity, Quizzes } from './web.ts';

const API = 'https://discord.com/api/v10';
const OPEN_CANVAS = 'open-canvas';
export const DEFAULTS = { points: 5, seconds: 30 };
/** Discord accepts follow-ups for 15 minutes. Stop a little earlier. */
const FOLLOW_UP_LIMIT = 14.5 * 60_000;
/** Most questions listed in the results, so they fit in one message. */
const MOST_LISTED = 15;
/** Discord shows no more than this while someone types. */
const MOST_CHOICES = 25;

export interface Credentials {
  clientId: string;
  clientSecret: string;
  token: string;
}

async function api<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, init);
  // The rest of a longer path can have the ID of a channel, which the log must not keep.
  if (!response.ok) throw new Error(`Discord ${path.split('/', 4).join('/')}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

/**
 * Find out who is playing and where. The login code proves who they are, and
 * Discord's own record of the Activity proves which channel they are in.
 */
export async function identify(
  credentials: Credentials,
  code: string,
  instanceId: string,
  retryAfter = 1000,
): Promise<Identity> {
  const { clientId, clientSecret, token } = credentials;
  const { access_token } = await api<{ access_token: string }>('/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
    }),
  });
  const user = await api<{ id: string; username: string; global_name: string | null }>('/users/@me', {
    headers: { authorization: `Bearer ${access_token}` },
  });

  // Someone who has only just opened the canvas may not be listed yet.
  for (let attempt = 1; ; attempt++) {
    try {
      const { users, location } = await api<{ users: string[]; location: { channel_id: string; guild_id?: string | null } }>(
        `/applications/${clientId}/activity-instances/${encodeURIComponent(instanceId)}`,
        { headers: { authorization: `Bot ${token}` } },
      );
      if (!users.includes(user.id)) throw new Error('This player is not in that Activity');
      return {
        id: user.id,
        name: user.global_name ?? user.username,
        room: instanceId,
        channelId: location.channel_id,
        guildId: location.guild_id ?? null,
      };
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryAfter));
    }
  }
}

export function formatResults({ settings, standings, questions }: Summary): string {
  const scores = standings.map(({ id, score }) => {
    const rank = standings.filter((other) => other.score > score).length + 1;
    const withHint = questions.filter((q) => q.solvedBy.includes(id) && q.hinted.includes(id)).length;
    return `${rank}. <@${id}>: ${score}${withHint ? ` (${withHint} with a hint)` : ''}`;
  });
  const shown = questions.slice(-MOST_LISTED);
  const list = shown.map(({ question: q, solvedBy, hinted }) => {
    const who = solvedBy.length ? solvedBy.map((id) => `<@${id}>${hinted.includes(id) ? '💡' : ''}`).join(' ') : '–';
    return `${q.before}【${q.reading}】${q.after} → **${q.answers[0]}** ${who}`;
  });
  const hidden = questions.length - shown.length;
  const heading = `**書き取り: final scores** (${settings.deck}, ${describeGoal(settings)})`;
  const lines = [heading, ...scores, '', ...(hidden ? [`(${hidden} earlier questions not shown)`] : []), ...list];
  while (lines.join('\n').length > 2000) lines.pop();
  return lines.join('\n');
}

/** A command or button press, and when Discord has the answer to it. */
interface Answered {
  interaction: ChatInputCommandInteraction | ButtonInteraction;
  answered: Promise<unknown>;
}

/** A warning for whoever starts a quiz where postResults() can only reply to a command or button. */
function scoresNote(interaction: ChatInputCommandInteraction): string | null {
  const late = 'The scores only arrive if the quiz ends within about 15 minutes of the last /kakitori or 書く press.';
  if (!interaction.inGuild()) return interaction.context === InteractionContextType.BotDM ? null : late;
  if (!interaction.inCachedGuild()) return `${late} Add me to this server to always get them.`;
  const { ViewChannel, SendMessages, SendMessagesInThreads } = PermissionFlagsBits;
  const inThread = interaction.channel?.isThread();
  if (interaction.appPermissions.has([ViewChannel, inThread ? SendMessagesInThreads : SendMessages])) return null;
  return `${late} Give me "View Channel" and "Send Messages${inThread ? ' in Threads' : ''}" here to always get them.`;
}

/** Write the same thing the same way: 準１, 7～5 and 7-5 are what some keyboards give for 準1 and 7〜5. */
const plainly = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[〜~ー–]/g, '-');

/** The deck with this name, or else all that have every word of the search in their name. */
export function findDecks(decks: readonly string[], search: string): string[] {
  const exact = decks.filter((name) => plainly(name) === plainly(search).trim());
  if (exact.length) return exact;
  const words = plainly(search).split(/\s+/);
  return decks.filter((name) => words.every((word) => plainly(name).includes(word)));
}

const buildCommand = (decks: readonly string[]) =>
  new SlashCommandBuilder()
    .setName('kakitori')
    .setDescription('Start a 書き取り quiz in this channel')
    .addStringOption((option) =>
      option
        .setName('deck')
        .setDescription(`Where the questions come from (normally ${decks[0]})`)
        // Fixed choices would be limited to 25, and Discord's app can show old ones for hours.
        .setAutocomplete(true)
        .setMaxLength(100),
    )
    .addIntegerOption((option) =>
      option
        .setName('points')
        .setDescription(`Points needed to win (normally ${DEFAULTS.points})`)
        .setMinValue(1)
        .setMaxValue(MOST_TO_WIN),
    )
    .addIntegerOption((option) =>
      option
        .setName('seconds')
        .setDescription(`Time to write one kanji (normally ${DEFAULTS.seconds}). Each extra kanji adds ${EXTRA_SECONDS}.`)
        .setMinValue(LEAST_SECONDS)
        .setMaxValue(MOST_SECONDS),
    )
    .setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
    .setContexts(
      InteractionContextType.Guild,
      InteractionContextType.BotDM,
      InteractionContextType.PrivateChannel,
    );

export class Bot {
  readonly #decks: readonly string[];
  readonly #quizzes: Quizzes;
  readonly #backups: Backups;
  readonly #client = new Client({ intents: [GatewayIntentBits.Guilds] });
  /** Recent commands and button presses by channel, newest first. */
  readonly #recent = new Map<string, Answered[]>();

  /** `decks` are the names to choose from. The first is the usual one. */
  constructor(decks: readonly string[], quizzes: Quizzes, backups: Backups) {
    this.#decks = decks;
    this.#quizzes = quizzes;
    this.#backups = backups;
    this.#client.once(Events.ClientReady, async (ready) => {
      // create() adds or updates one command. set() would replace the whole list,
      // including the "Launch" command Discord makes for Activities.
      try {
        for (const command of [buildCommand(decks), myDataCommand]) await ready.application.commands.create(command);
        console.log(`Logged in as ${ready.user.tag}. The commands are registered.`);
      } catch (error) {
        console.error('Could not update the commands, so they stay as they were:', error);
      }
    });
    // Without this, a lost connection would end the process. It reconnects by itself.
    this.#client.on(Events.Error, (error) => console.error('Discord connection problem:', error));
    this.#client.on(Events.InteractionCreate, (interaction) => {
      this.#handle(interaction).catch((error) => console.error('Interaction failed:', error));
    });
  }

  async start(token: string): Promise<void> {
    await this.#client.login(token);
  }

  async stop(): Promise<void> {
    await this.#client.destroy();
  }

  /** Whether it is connected. The client's own isReady() stays true when the connection is lost. */
  get ready(): boolean {
    return this.#client.isReady() && this.#client.ws.shards.every(({ status }) => status === Status.Ready);
  }

  async postResults(channelId: string, summary: Summary): Promise<void> {
    // Mentions show names here, without notifying anyone.
    const message = { content: formatResults(summary), allowedMentions: { parse: [] } };
    try {
      const channel = await this.#client.channels.fetch(channelId);
      if (channel?.isSendable()) return void (await channel.send(message));
    } catch {
      // The app is installed without a bot in this server, or it can't post here.
    }
    for (const { interaction, answered } of this.#recentIn(channelId)) {
      try {
        // Nothing can follow up before that.
        await answered;
        return void (await interaction.followUp(message));
      } catch {
        // Try the next one.
      }
    }
    console.error('Could not post the scores. Give the bot "Send Messages" in that channel.');
  }

  #recentIn(channelId: string) {
    const recent = this.#recent.get(channelId) ?? [];
    return recent.filter(({ interaction }) => Date.now() - interaction.createdTimestamp < FOLLOW_UP_LIMIT);
  }

  #remember(interaction: Answered['interaction'], answered: Answered['answered']): void {
    const { channelId } = interaction;
    this.#recent.set(channelId, [{ interaction, answered }, ...this.#recentIn(channelId)].slice(0, 5));
  }

  async #suggest(interaction: AutocompleteInteraction): Promise<void> {
    const found = findDecks(this.#decks, interaction.options.getFocused());
    await interaction.respond(found.slice(0, MOST_CHOICES).map((name) => ({ name, value: name })));
  }

  async #handle(interaction: Interaction): Promise<void> {
    if (await answerMyData(interaction, this.#backups)) return;
    if (interaction.isAutocomplete()) {
      await this.#suggest(interaction);
    } else if (interaction.isChatInputCommand() && interaction.commandName === 'kakitori') {
      // Nobody has to pick one of the suggestions, so this can be any text.
      const search = interaction.options.getString('deck') ?? this.#decks[0]!;
      const found = findDecks(this.#decks, search);
      if (found.length !== 1) {
        const problem = found.length ? 'More than one deck fits' : 'There is no deck for';
        await interaction.reply({
          content: `${problem} "${search}". Choose one from the list that appears while you type.`,
          flags: MessageFlags.Ephemeral,
          allowedMentions: { parse: [] },
        });
        return;
      }
      const settings = {
        deck: found[0]!,
        points: interaction.options.getInteger('points') ?? DEFAULTS.points,
        seconds: interaction.options.getInteger('seconds') ?? DEFAULTS.seconds,
      };
      // Without any options, somebody may only want the button for a quiz that others have open already.
      let current = interaction.options.data.length ? null : this.#quizzes.current(interaction.channelId);
      let next = '';
      if (!current) {
        current = this.#quizzes.choose(interaction.channelId, settings, interaction.user.id, interaction.guildId);
        if (current) {
          next = `\nAfter this quiz: ${describeRules(settings)}. To play that now, press End quiz in the canvas.`;
        }
      }
      const button = new ButtonBuilder().setCustomId(OPEN_CANVAS).setLabel('書く').setStyle(ButtonStyle.Primary);
      const reply = interaction.reply({
        content: `**書き取り**: ${describeRules(current ?? settings)}. Press 書く to join.${next}`,
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)],
      });
      // Before the reply has arrived, as the scores of a quiz that this has just ended may need it.
      this.#remember(interaction, reply);
      await reply;
      const note = scoresNote(interaction);
      if (note) await interaction.followUp({ content: note, flags: MessageFlags.Ephemeral });
    } else if (interaction.isButton() && interaction.customId === OPEN_CANVAS) {
      try {
        await interaction.launchActivity();
        this.#remember(interaction, Promise.resolve());
      } catch (error) {
        console.error('Could not launch the Activity:', error);
        await interaction.reply({
          content: 'The canvas could not be opened. Is "Enable Activities" on in the Developer Portal?',
          flags: MessageFlags.Ephemeral,
        });
      }
    }
  }
}
