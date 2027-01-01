import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  ChannelType,
  Client,
  InteractionContextType,
  InteractionType,
  MessageFlags,
  PermissionFlagsBits,
  SnowflakeUtil,
  Status,
} from 'discord.js';
import type { Backups } from '../server/backups.ts';
import { Bot, findDecks, formatResults, identify } from '../server/discord.ts';
import type { Question } from '../server/questions.ts';
import type { Quizzes } from '../server/web.ts';
import type { Settings } from '../shared/protocol.ts';

const credentials = { clientId: 'app', clientSecret: 'secret', token: 'token' };

/** Stand in for Discord. `usersByAttempt` is who it lists each time we ask. */
function fakeDiscord(t: TestContext, usersByAttempt: string[][], guild?: string) {
  const calls: { url: string; init: RequestInit }[] = [];
  let attempt = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith('/oauth2/token')) return Response.json({ access_token: 'access' });
    if (url.endsWith('/users/@me')) return Response.json({ id: '1', username: 'aki', global_name: 'Aki' });
    const users = usersByAttempt[Math.min(attempt++, usersByAttempt.length - 1)]!;
    return Response.json({ users, location: { channel_id: 'channel', ...(guild && { guild_id: guild }) } });
  });
  return calls;
}

test('identifies a player and their channel', async (t) => {
  const calls = fakeDiscord(t, [[], ['1', '2']]);
  assert.deepEqual(await identify(credentials, 'code', 'i-1', 0), {
    id: '1',
    name: 'Aki',
    room: 'i-1',
    channelId: 'channel',
    guildId: null,
  });
  assert.equal(String(calls[0]!.init.body), 'client_id=app&client_secret=secret&grant_type=authorization_code&code=code');
  assert.equal(calls.at(-1)!.url, 'https://discord.com/api/v10/applications/app/activity-instances/i-1');
  fakeDiscord(t, [['1']], 'guild');
  assert.equal((await identify(credentials, 'code', 'i-1', 0)).guildId, 'guild');
});

test('says what went wrong with a login, but not in which channel', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('activity-instances')) return new Response('', { status: 404 });
    return Response.json({ access_token: 'access', id: '1', username: 'aki', global_name: 'Aki' });
  });
  await assert.rejects(identify(credentials, 'code', 'i-1-gc-222-333', 0), {
    message: 'Discord /applications/app/activity-instances: HTTP 404',
  });
});

test('rejects someone who is not in the Activity', async (t) => {
  fakeDiscord(t, [['2']]);
  await assert.rejects(identify(credentials, 'code', 'i-1', 0), /not in that Activity/);
});

test('formats results, with shared places and a length limit', () => {
  const question: Question = { before: '', reading: 'アイクチ', after: 'に鍔', answers: ['匕首', '合口'], meaning: '' };
  const standings = [
    { id: '1', name: 'A', score: 3 },
    { id: '2', name: 'B', score: 3 },
    { id: '3', name: 'C', score: 0 },
  ];
  const settings = { deck: '国字', points: 3, seconds: 60 };
  const questions = [
    { question, solvedBy: ['1', '2'], hinted: ['2', '3'] },
    { question, solvedBy: ['2', '1'], hinted: ['2'] },
    { question, solvedBy: ['1', '2'], hinted: [] },
    { question, solvedBy: [], hinted: ['1'] },
  ];
  assert.equal(
    formatResults({ settings, standings, questions }),
    [
      '**書き取り: final scores** (国字, first to 3)',
      '1. <@1>: 3',
      '1. <@2>: 3 (2 with a hint)',
      '3. <@3>: 0',
      '',
      '【アイクチ】に鍔 → **匕首** <@1> <@2>💡',
      '【アイクチ】に鍔 → **匕首** <@2>💡 <@1>',
      '【アイクチ】に鍔 → **匕首** <@1> <@2>',
      '【アイクチ】に鍔 → **匕首** –',
    ].join('\n'),
  );
  assert.match(formatResults({ settings: { ...settings, misses: 1 }, standings, questions }), /\(国字, 1 missed question again\)/);
  assert.match(formatResults({ settings: { ...settings, misses: 7 }, standings, questions }), /\(国字, 7 missed questions again\)/);
  const long = Array(40).fill({ question: { ...question, after: '長'.repeat(200) }, solvedBy: ['1'], hinted: ['1'] });
  assert.ok(formatResults({ settings, standings, questions: long }).length <= 2000);
});

const NO_QUIZZES: Quizzes = { current: () => null, choose: () => null };
/** Only /mydata needs them, which has tests of its own. */
const NO_BACKUPS = {} as Backups;

test('stays up when Discord has a problem', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  t.mock.method(Client.prototype, 'login', async function (this: Client) {
    const commands = { create: async () => Promise.reject(new Error('HTTP 503')) };
    this.emit('clientReady', { user: { tag: 'suzuri#0' }, application: { commands } } as unknown as Client<true>);
    this.emit('error', new Error('connection lost'));
    return '';
  });
  await new Bot(['諺'], NO_QUIZZES, NO_BACKUPS).start('token');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(logged.mock.callCount(), 2);
});

/** The parts of a client that Discord's messages go through. */
interface Internals {
  actions: { InteractionCreate: { handle: (data: unknown) => void } };
  channels: { _add: (data: unknown, guild: unknown) => void };
  guilds: { _add: (data: unknown) => unknown };
}

interface Sent {
  content: string;
  flags?: number;
  choices?: { name: string; value: string }[];
}

interface Place {
  context: InteractionContextType;
  guild_id?: string;
  channel?: string;
  can?: bigint;
}

const DECKS = ['故事成語・諺', '書き取り 10〜8級', '書き取り 2級', '四字熟語 準1級', '四字熟語 2級'];

/** Start a bot in the server "g", with a channel "c" and a thread "t". */
async function startBot(t: TestContext, quizzes = NO_QUIZZES) {
  let client!: Client;
  t.mock.method(Client.prototype, 'login', async function (this: Client) {
    client = this;
    return '';
  });
  const bot = new Bot(DECKS, quizzes, NO_BACKUPS);
  await bot.start('token');
  const { actions, channels, guilds } = client as unknown as Internals;
  const guild = guilds._add({ id: 'g', unavailable: true });
  channels._add({ id: 'c', type: ChannelType.GuildText }, guild);
  channels._add({ id: 't', type: ChannelType.PublicThread, parent_id: 'c' }, guild);

  /** Send /kakitori, or what is typed so far, and see what comes back. */
  async function send(place: Place, deck?: string, typing = false): Promise<Sent[]> {
    const sent: Sent[] = [];
    t.mock.method(client.rest, 'post', async (_: string, { body }: { body: Sent & { data?: Sent } }) => {
      sent.push(body.data ?? body);
      return { id: 'm', channel_id: 'c', author: { id: 'app' } };
    });
    actions.InteractionCreate.handle({
      // Holds the time, and Discord only takes follow-ups for a while.
      id: SnowflakeUtil.generate().toString(),
      application_id: 'app',
      type: typing ? InteractionType.ApplicationCommandAutocomplete : InteractionType.ApplicationCommand,
      token: 'token',
      data: {
        id: '2',
        name: 'kakitori',
        type: ApplicationCommandType.ChatInput,
        options:
          deck === undefined
            ? []
            : [{ name: 'deck', type: ApplicationCommandOptionType.String, value: deck, focused: typing }],
      },
      context: place.context,
      ...(place.guild_id
        ? { guild_id: place.guild_id, member: { user: { id: 'aki' }, roles: [], permissions: '0' } }
        : { user: { id: 'aki' } }),
      channel: { id: place.channel ?? 'c', type: ChannelType.GuildText },
      app_permissions: String(place.can ?? 0n),
      entitlements: [],
      authorizing_integration_owners: {},
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    return sent;
  }

  /** Start a quiz, and see which private notes come back. */
  async function kakitori(place: Place) {
    const sent = await send(place);
    assert.match(sent[0]!.content, /Press 書く to join/);
    assert.ok(!sent[0]!.flags);
    for (const note of sent.slice(1)) assert.equal(note.flags, MessageFlags.Ephemeral);
    return sent.slice(1).map(({ content }) => content);
  }
  return { bot, client, send, kakitori };
}

test('says privately if the scores may not arrive', async (t) => {
  const { kakitori } = await startBot(t);
  const { ViewChannel, SendMessages, SendMessagesInThreads, Administrator } = PermissionFlagsBits;
  const inServer = { context: InteractionContextType.Guild, guild_id: 'g' };
  const late = /only arrive if the quiz ends within about 15 minutes/;

  assert.deepEqual(await kakitori({ ...inServer, can: ViewChannel | SendMessages }), []);
  assert.deepEqual(await kakitori({ ...inServer, can: Administrator }), []);
  assert.deepEqual(await kakitori({ ...inServer, channel: 't', can: ViewChannel | SendMessagesInThreads }), []);
  assert.deepEqual(await kakitori({ context: InteractionContextType.BotDM }), []);

  const cases = [
    [{ ...inServer, can: ViewChannel | SendMessagesInThreads }, /"Send Messages"/],
    [{ ...inServer, can: SendMessages }, /"View Channel"/],
    [{ ...inServer, channel: 't', can: ViewChannel | SendMessages }, /"Send Messages in Threads"/],
    [{ ...inServer, guild_id: 'other', can: ViewChannel | SendMessages }, /Add me to this server/],
    [{ context: InteractionContextType.PrivateChannel, can: ViewChannel | SendMessages }, late],
  ] as const;
  for (const [place, fix] of cases) {
    const notes = await kakitori(place);
    assert.equal(notes.length, 1);
    assert.match(notes[0]!, late);
    assert.match(notes[0]!, fix);
  }
});

test('finds decks by any part of their name, however it is typed', () => {
  assert.deepEqual(findDecks(DECKS, ''), DECKS);
  assert.deepEqual(findDecks(DECKS, '四字'), ['四字熟語 準1級', '四字熟語 2級']);
  assert.deepEqual(findDecks(DECKS, '準１'), ['四字熟語 準1級']);
  assert.deepEqual(findDecks(DECKS, ' 2級　書き取り'), ['書き取り 2級']);
  for (const range of ['10〜8', '10～8', '10~8', '10-8']) assert.deepEqual(findDecks(DECKS, range), ['書き取り 10〜8級']);
  assert.deepEqual(findDecks([...DECKS, '四字熟語 準2級'], '四字熟語　２級'), ['四字熟語 2級'], 'the whole name, so not 準2級 as well');
  assert.deepEqual(findDecks(DECKS, '英検'), []);
});

test('suggests decks while somebody types, up to as many as Discord allows', async (t) => {
  const { send } = await startBot(t);
  const place = { context: InteractionContextType.BotDM };
  const [answer, ...others] = await send(place, '四字', true);
  for (const key of ['name', 'value'] as const) {
    assert.deepEqual(answer!.choices!.map((choice) => choice[key]), ['四字熟語 準1級', '四字熟語 2級']);
  }
  assert.equal(others.length, 0);
  DECKS.push(...Array.from({ length: 30 }, (_, i) => `その他 ${i}`));
  t.after(() => DECKS.splice(-30));
  assert.equal((await send(place, '', true))[0]!.choices!.length, 25);
});

test('starts with the deck that was meant, or says privately that it is not clear', async (t) => {
  const chosen: Settings[] = [];
  const { send } = await startBot(t, { ...NO_QUIZZES, choose: (_, settings) => (chosen.push(settings), null) });
  const place = { context: InteractionContextType.BotDM };
  for (const [typed, deck] of [
    [undefined, '故事成語・諺'],
    ['四字熟語 2級', '四字熟語 2級'],
    ['準１', '四字熟語 準1級'],
  ] as const) {
    const [answer] = await send(place, typed);
    assert.match(answer!.content, new RegExp(`${deck}, first to 5`));
    assert.deepEqual(chosen.pop(), { deck, points: 5, seconds: 30 });
  }
  for (const [typed, problem] of [
    ['四字', /^More than one deck fits "四字"/],
    ['英検', /^There is no deck for "英検"/],
  ] as const) {
    const [answer, ...others] = await send(place, typed);
    assert.match(answer!.content, problem);
    assert.equal(answer!.flags, MessageFlags.Ephemeral);
    assert.equal(others.length, 0);
    assert.equal(chosen.length, 0, 'stays as it was');
  }
});

test('says so if another quiz goes on first', async (t) => {
  const quiz = { deck: '四字熟語 準1級', points: 7, seconds: 30 };
  const chosen: string[][] = [];
  let goesOn: typeof quiz | null = quiz;
  const { send } = await startBot(t, {
    current: () => quiz,
    choose: (channelId, { deck }, by) => {
      chosen.push([channelId, deck, by]);
      return goesOn;
    },
  });
  const place = { context: InteractionContextType.BotDM };
  const [first] = await send(place, '四字熟語 2級');
  assert.match(first!.content, /準1級, first to 7.*Press 書く to join\.\nAfter this quiz: 四字熟語 2級, first to 5.*End quiz/s);
  assert.deepEqual(chosen, [['c', '四字熟語 2級', 'aki']]);

  const [button] = await send(place);
  assert.match(button!.content, /準1級, first to 7.*Press 書く to join\.$/, 'only asks for the button');
  assert.equal(chosen.length, 1);

  goesOn = null;
  const [now] = await send(place, '書き取り 2級');
  assert.match(now!.content, /書き取り 2級, first to 5.*Press 書く to join\.$/);
});

test('posts the scores of a quiz that /kakitori has just ended after its reply', async (t) => {
  const summary = { settings: { deck: '国字', points: 3, seconds: 30 }, standings: [], questions: [] };
  let posted: Promise<void> | undefined;
  const { bot, client, send } = await startBot(t, {
    current: () => null,
    choose: (channelId) => {
      posted = bot.postResults(channelId, summary);
      return null;
    },
  });
  // The bot is not in this channel, and Discord says so before the reply is through.
  t.mock.method(client.channels, 'fetch', async () => Promise.reject(new Error('Missing Access')));
  const sent = await send({ context: InteractionContextType.PrivateChannel }, '書き取り 2級');
  await posted;
  assert.match(sent[0]!.content, /Press 書く to join/);
  assert.ok(sent.some(({ content }) => content.includes('final scores')));
});

test('knows whether it is connected', async (t) => {
  const { bot, client } = await startBot(t);
  assert.equal(bot.ready, false);
  const shard = { status: Status.Ready };
  client.ws.status = Status.Ready;
  client.ws.shards.set(0, shard as never);
  assert.equal(bot.ready, true);
  shard.status = Status.Connecting;
  assert.equal(bot.ready, false);
  shard.status = Status.Ready;
  await bot.stop();
  assert.equal(bot.ready, false);
});
