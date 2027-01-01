import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  ApplicationCommandType,
  ChannelType,
  Client,
  ComponentType,
  InteractionContextType,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
  SnowflakeUtil,
} from 'discord.js';
import { Backups } from '../server/backups.ts';
import { Bot } from '../server/discord.ts';
import type { Answer } from '../server/game.ts';
import { ANSWERS, LOCAL_KEY, NOTHING, Store, WRITING } from '../server/store.ts';

const NOW = Date.UTC(2027, 0, 1, 12);
const question = { id: '1', before: '懐に', reading: 'アイクチ', after: 'を忍ばせる', answers: ['匕首'], meaning: '意味' };
const answer = (player: string, number: number): Answer => ({
  player,
  quiz: 'q',
  number,
  players: 2,
  kind: 'quiz',
  deck: '諺',
  question,
  outcome: 'right',
  tries: 1,
  hints: 0,
  time: 5300,
});

interface Component {
  custom_id?: string;
  label?: string;
  url?: string;
  disabled?: boolean;
  options?: { value: string; default: boolean; label: string }[];
}

/** What a player gets to see: the message, and whether only they do. */
interface Seen {
  content?: string;
  components: Component[];
  file?: { fields: Record<string, string>; answers: Record<string, unknown>[] };
  isPrivate: boolean;
}

/** Start a bot with a store of its own. Aki has two answers, and Ben one. */
async function startBot(t: TestContext, privacyPage?: string, tooLarge = false) {
  const folder = mkdtempSync(join(tmpdir(), 'suzuri-'));
  const store = new Store(join(folder, 'suzuri.db'), LOCAL_KEY);
  const backups = new Backups(store, join(folder, 'backups'), (path) => new Store(path, LOCAL_KEY));
  t.after(() => {
    store.close();
    rmSync(folder, { recursive: true });
  });
  store.save('g', [answer('aki', 1), answer('ben', 1)], NOW);
  store.save('g', [answer('aki', 2)], NOW);

  let client!: Client;
  t.mock.method(Client.prototype, 'login', async function (this: Client) {
    client = this;
    return '';
  });
  await new Bot(['諺'], { current: () => null, choose: () => null }, backups).start('token');
  const internals = client as unknown as {
    actions: { InteractionCreate: { handle: (data: unknown) => void } };
    application: unknown;
  };
  internals.application = { fetch: async () => (privacyPage === undefined ? Promise.reject(new Error('503')) : { privacyPolicyURL: privacyPage }) };

  let seen!: Seen;
  interface Body {
    type?: InteractionResponseType;
    data?: { content?: string; flags?: number; components?: { components: Component[] }[] };
  }
  const note = ({ content, components }: NonNullable<Body['data']>) => {
    Object.assign(seen, { content, components: (components ?? []).flatMap((row) => row.components) });
  };
  t.mock.method(client.rest, 'post', async (_: string, { body }: { body: Body }) => {
    seen = { components: [], isPrivate: body.data?.flags === MessageFlags.Ephemeral || body.type !== InteractionResponseType.DeferredChannelMessageWithSource };
    if (body.data) note(body.data);
    return { id: 'm', channel_id: 'c', author: { id: 'app' } };
  });
  t.mock.method(client.rest, 'patch', async (_: string, { body, files }: { body: Body['data']; files?: { name: string; data: Buffer }[] }) => {
    if (body) note(body);
    if (files?.length) {
      if (tooLarge) throw new Error('Request entity too large');
      assert.equal(files[0]!.name, 'suzuri.json');
      seen.file = JSON.parse(String(files[0]!.data));
    }
    return { id: 'm', channel_id: 'c', author: { id: 'app' } };
  });

  async function interact(user: string, rest: object): Promise<Seen> {
    internals.actions.InteractionCreate.handle({
      id: SnowflakeUtil.generate().toString(),
      application_id: 'app',
      token: 'token',
      context: InteractionContextType.BotDM,
      user: { id: user },
      channel: { id: 'c', type: ChannelType.DM },
      app_permissions: '0',
      entitlements: [],
      authorizing_integration_owners: {},
      ...rest,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    return seen;
  }
  /** Use /mydata. */
  const ask = (user: string) =>
    interact(user, {
      type: InteractionType.ApplicationCommand,
      data: { id: '2', name: 'mydata', type: ApplicationCommandType.ChatInput },
    });
  /** Press a button, or choose from the menu, under any reply to /mydata. */
  const press = (user: string, custom_id: string, values?: string[]) =>
    interact(user, {
      type: InteractionType.MessageComponent,
      message: { id: 'm', channel_id: 'c', author: { id: 'app' } },
      data: { custom_id, component_type: values ? ComponentType.StringSelect : ComponentType.Button, values },
    });
  return { store, backups, ask, press };
}

const labels = ({ components }: Seen) => components.map(({ label, disabled }) => (disabled ? `(${label})` : label)).slice(1);
const chosen = ({ components: [menu] }: Seen) => menu!.options!.filter((option) => option.default).map(({ value }) => Number(value));

test('shows a player privately what is saved about them', async (t) => {
  const { ask } = await startBot(t, 'https://example.org/privacy.html');
  const aki = await ask('aki');
  assert.equal(aki.isPrivate, true);
  assert.equal(aki.content, `Suzuri remembers **2** of your answers, the first from <t:${NOW / 1000}:D>.`);
  assert.deepEqual(labels(aki), ['Download', 'Delete everything', 'Privacy']);
  assert.equal(aki.components.at(-1)!.url, 'https://example.org/privacy.html');
  assert.deepEqual(chosen(aki), [ANSWERS]);
  const nobody = await ask('nobody');
  assert.equal(nobody.content, 'Suzuri remembers none of your answers.');
  assert.deepEqual(labels(nobody), ['(Download)', 'Delete everything', 'Privacy']);
});

test('works without the address of the privacy page', async (t) => {
  for (const missing of [undefined, '']) {
    const { ask } = await startBot(t, missing);
    assert.deepEqual(labels(await ask('aki')), ['Download', 'Delete everything']);
  }
});

test('hands out everything about whoever asks, and explains each field', async (t) => {
  const { store, press } = await startBot(t, '');
  store.choose('aki', WRITING);
  store.save('g', [{ ...answer('aki', 2), outcome: 'appealed', boxes: [[[0, 0, 1, 1]]] }]);
  const { file, isPrivate } = await press('aki', 'mydata download');
  assert.equal(isPrivate, true);
  assert.deepEqual(file!.answers.map(({ number, at, asked }) => [number, at, asked]), [
    [1, '2027-01-01T12:00:00.000Z', '懐に【アイクチ】を忍ばせる → 匕首'],
    [2, '2027-01-01T12:00:00.000Z', '懐に【アイクチ】を忍ばせる → 匕首'],
  ]);
  assert.deepEqual(file!.answers[1]!.writing, { answers: ['匕首'], boxes: [[[0, 0, 1, 1]]] });
  assert.deepEqual(Object.keys(file!.fields).sort(), Object.keys(file!.answers[1]!).sort());
  assert.equal((await press('ben', 'mydata download')).file!.answers.length, 1);
});

test('deletes everything about whoever asks, once they are sure', async (t) => {
  const { store, backups, press } = await startBot(t, '');
  backups.daily(new Date(NOW));
  const sure = await press('aki', 'mydata delete');
  assert.match(sure.content!, /^Suzuri remembers \*\*2\*\* of your answers.* Delete everything\? It can't be brought back\.$/);
  assert.deepEqual(sure.components.map(({ label }) => label), ['Delete everything', 'Keep it']);
  assert.match((await press('aki', 'mydata keep')).content!, /^Suzuri remembers \*\*2\*\*/);

  // The same button, pressed by somebody else, is about them.
  assert.match((await press('ben', 'mydata delete now')).content!, /^Everything is deleted\. What you answer from now on is saved again/);
  assert.deepEqual(['aki', 'ben'].map((id) => store.about(id).answers), [2, 0]);
  store.choose('aki', NOTHING);
  const deleted = await press('aki', 'mydata delete now');
  assert.equal(deleted.content, 'Everything is deleted. Suzuri remembers none of your answers.');
  assert.deepEqual(chosen(deleted), [NOTHING]);
  await backups.change((copy) => assert.equal(copy.check(), 0));
});

test('saves what each player chooses', async (t) => {
  const { store, press } = await startBot(t, '');
  for (const saves of [WRITING, NOTHING, ANSWERS]) {
    assert.deepEqual(chosen(await press('aki', 'mydata saves', [String(saves)])), [saves]);
    assert.equal(store.saves('aki'), saves);
  }
  assert.deepEqual(chosen(await press('aki', 'mydata saves', ['7'])), [ANSWERS]);
  assert.equal(store.saves('ben'), ANSWERS);
});

test('says so if something could not be deleted', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store, backups, press } = await startBot(t, '');
  t.mock.method(backups, 'change', async () => Promise.reject(new Error('database is locked')), { times: 1 });
  assert.match((await press('aki', 'mydata delete now')).content!, /^That did not work\. .*remembers \*\*2\*\*/s);
  assert.equal(store.about('aki').answers, 2);
  assert.match((await press('aki', 'mydata delete now')).content!, /^Everything is deleted/);
});

test('says so if a download does not arrive', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const { press } = await startBot(t, '', true);
  const { content, file } = await press('aki', 'mydata download');
  assert.match(content!, /^That did not work\. Try again later/);
  assert.equal(file, undefined);
  assert.equal(logged.mock.callCount(), 1);
});
