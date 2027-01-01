import {
  ActionRowBuilder,
  ApplicationIntegrationType,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  type Interaction,
} from 'discord.js';
import type { Backups } from './backups.ts';
import { ANSWERS, NOTHING, WRITING, type About, type Saves, type Store } from './store.ts';

const COMMAND = 'mydata';
const [SAVES, DOWNLOAD, DELETE, DELETE_NOW, KEEP] = ['saves', 'download', 'delete', 'delete now', 'keep'].map(
  (name) => `${COMMAND} ${name}`,
) as [string, string, string, string, string];

export const myDataCommand = new SlashCommandBuilder()
  .setName(COMMAND)
  .setDescription('See, download or delete what Suzuri remembers about you')
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
  .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel);

const CHOICES: { saves: Saves; label: string; description: string }[] = [
  { saves: NOTHING, label: 'Save nothing from now on', description: 'Your answers so far stay until you delete them. Saved writing is deleted now.' },
  { saves: ANSWERS, label: 'Save how I answer', description: 'Whether you were right, your tries, hints and time. Saved writing is deleted now.' },
  {
    saves: WRITING,
    label: 'Also save my writing when it was refused by mistake',
    description: 'This helps Suzuri to read it. Only if you are 16 or older.',
  },
];

/** Goes with a download, for whoever reads it. */
const FIELDS = {
  quiz: 'The same for all questions of one quiz',
  number: 'Counts the questions',
  players: 'How many people had played in that quiz by then',
  kind: '"quiz", or "again" in a round of misses',
  guild: 'The ID of the Discord server, or null in direct messages',
  deck: 'Where the question came from',
  question: 'The ID of the question',
  asked: 'The question and its answer',
  at: 'When the question ended',
  outcome:
    '"right" at once, "retried" until it was right, "appealed" if it was refused but got the point after all, "wrong", "gave up", or "blank" if you did nothing',
  tries: 'How often you submitted something',
  hints: 'How many hints you had',
  time: 'After how many milliseconds you last submitted something, took a hint or gave up',
  writing: 'What you wrote if it was refused by mistake, as strokes [x, y, x, y, …] in each box',
};

const row = (...buttons: ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
const button = (id: string, label: string, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

function describe({ answers, since, writing }: About): string {
  if (!answers) return 'Suzuri remembers none of your answers.';
  const count = answers.toLocaleString('en');
  const first = `<t:${Math.floor(since! / 1000)}:D>`;
  const written = writing ? `, and your writing for ${writing} of them` : '';
  return `Suzuri remembers **${count}** of your answers, the first from ${first}${written}.`;
}

/** The reply to /mydata: what is saved about this player, and what they can do about it. */
async function overview({ client, user }: Interaction, store: Store, done = '') {
  const about = store.about(user.id);
  const menu = new StringSelectMenuBuilder().setCustomId(SAVES).addOptions(
    CHOICES.map(({ saves, label, description }) => ({
      value: String(saves),
      label,
      description,
      default: saves === about.saves,
    })),
  );
  const buttons = [
    button(DOWNLOAD, 'Download').setDisabled(!about.answers),
    // Also without answers, as the choice above is saved as well.
    button(DELETE, 'Delete everything', ButtonStyle.Danger),
  ];
  // The address is entered in the Developer Portal, and only comes along when asked for.
  const app = await client.application!.fetch().catch(() => null);
  if (app?.privacyPolicyURL) {
    buttons.push(new ButtonBuilder().setURL(app.privacyPolicyURL).setLabel('Privacy').setStyle(ButtonStyle.Link));
  }
  return {
    content: done + describe(about),
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu), row(...buttons)],
  };
}

const FAILED = 'That did not work. Try again later, or ask the person who runs Suzuri. ';

/** Change what is saved, and say how that went. */
async function change(backups: Backups, how: (store: Store) => void, done: string): Promise<string> {
  try {
    await backups.change(how);
    return done;
  } catch (error) {
    console.error('Could not change what is saved about a player:', error);
    return FAILED;
  }
}

/** Answer /mydata and the buttons under its reply, which only the player can see. Returns false for anything else. */
export async function answerMyData(interaction: Interaction, backups: Backups): Promise<boolean> {
  const { store } = backups;
  // Of whoever pressed it. No button holds an ID.
  const { id } = interaction.user;
  if (interaction.isChatInputCommand() && interaction.commandName === COMMAND) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await interaction.editReply(await overview(interaction, store));
    return true;
  }
  if (!interaction.isMessageComponent() || !interaction.customId.startsWith(`${COMMAND} `)) return false;
  if (interaction.customId === DOWNLOAD) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const file = JSON.stringify({ fields: FIELDS, answers: store.answersOf(id) }, null, 1);
    try {
      await interaction.editReply({ files: [new AttachmentBuilder(Buffer.from(file), { name: 'suzuri.json' })] });
    } catch (error) {
      console.error('Could not send a download:', error);
      await interaction.editReply(FAILED);
    }
    return true;
  }
  if (interaction.customId === DELETE) {
    await interaction.update({
      content: `${describe(store.about(id))} Delete everything? It can't be brought back.`,
      components: [row(button(DELETE_NOW, 'Delete everything', ButtonStyle.Danger), button(KEEP, 'Keep it'))],
    });
    return true;
  }
  await interaction.deferUpdate();
  let done = '';
  if (interaction.customId === DELETE_NOW) {
    const later = store.saves(id) === NOTHING ? '' : 'What you answer from now on is saved again, unless you choose "Save nothing". ';
    done = await change(backups, (store) => store.forget(id), `Everything is deleted. ${later}`);
  } else if (interaction.isStringSelectMenu()) {
    const choice = CHOICES.find(({ saves }) => String(saves) === interaction.values[0]);
    if (choice) done = await change(backups, (store) => store.choose(id, choice.saves), '');
  }
  await interaction.editReply(await overview(interaction, store, done));
  return true;
}
