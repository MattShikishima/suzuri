import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Backups } from '../server/backups.ts';
import type { Answer } from '../server/game.ts';
import { sealWith } from '../server/seal.ts';
import { ANSWERS, KEPT, NOTHING, type Saves, Store, WRITING } from '../server/store.ts';

const KEY = '0123456789abcdef'.repeat(4);
const [AKI, BEN, GUILD, CHANNEL] = ['100000000000000001', '100000000000000002', '200000000000000001', '300000000000000001'];
const DAY = 24 * 60 * 60_000;
const NOW = Date.UTC(2027, 0, 1, 12);
const question = { id: '1', before: '懐に', reading: 'アイクチ', after: 'を忍ばせる', answers: ['匕首', '合口'], meaning: '意味' };
const boxes = [[[0.25, 0.5, 0.75, 1]], [[0, 0, 1, 1]]];

const answer = (player: string, number = 1, more: Partial<Answer> = {}): Answer => ({
  player,
  quiz: 'q',
  number,
  players: 2,
  kind: 'quiz',
  deck: '諺',
  question,
  outcome: 'wrong',
  tries: 2,
  hints: 1,
  time: 5300,
  ...more,
});

function newFolder(t: TestContext): string {
  const folder = mkdtempSync(join(tmpdir(), 'suzuri-'));
  t.after(() => rmSync(folder, { recursive: true }));
  return folder;
}

function openStore(t: TestContext, path: string, usually?: Saves): Store {
  const store = new Store(path, KEY, usually);
  t.after(() => {
    try {
      store.close();
    } catch {
      // The test has closed it.
    }
  });
  return store;
}

/** Everything in a folder, as it is on the disk. */
function contents(folder: string): Buffer {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return Buffer.concat(files.map(({ parentPath, name }) => readFileSync(join(parentPath, name))));
}

test('keeps answers and settings, also after it was closed', (t) => {
  const path = join(newFolder(t), 'suzuri.db');
  const store = openStore(t, path);
  store.save(GUILD, [answer(AKI), answer(BEN, 1, { outcome: 'blank', tries: 0, hints: 0, time: null })], NOW);
  store.save(null, [answer(AKI, 2, { question: { ...question, id: undefined }, kind: 'again' })], NOW + DAY);
  store.saveChannel(CHANNEL, { deck: '国字', points: 5, seconds: 30 });
  store.saveChannel(CHANNEL, { deck: '1級 mix', points: 7, seconds: 45 });
  store.close();

  const again = openStore(t, path);
  const asked = '懐に【アイクチ】を忍ばせる → 匕首';
  const saved = { quiz: 'q', number: 1, players: 2, kind: 'quiz', guild: GUILD, deck: '諺', question: question.id, asked, at: '2027-01-01T12:00:00.000Z', outcome: 'wrong', tries: 2, hints: 1, time: 5300 };
  assert.deepEqual(again.answersOf(AKI), [
    saved,
    { ...saved, number: 2, kind: 'again', guild: null, question: asked, at: '2027-01-02T12:00:00.000Z' },
  ]);
  assert.deepEqual(again.about(AKI), { answers: 2, since: NOW, writing: 0, saves: ANSWERS });
  assert.deepEqual(again.about('nobody'), { answers: 0, since: null, writing: 0, saves: ANSWERS });
  assert.equal(again.answersOf(BEN)[0]!.time, null);
  assert.deepEqual([...again.channels], [[CHANNEL, { deck: '1級 mix', points: 7, seconds: 45 }]]);
  assert.equal(again.check(), 3);
});

test('writes no ID and no handwriting to the disk as it is', (t) => {
  const folder = newFolder(t);
  const store = openStore(t, join(folder, 'suzuri.db'));
  store.choose(AKI, WRITING);
  store.save(GUILD, [answer(AKI)]);
  store.save(GUILD, [answer(AKI, 1, { outcome: 'appealed', boxes })]);
  store.saveChannel(CHANNEL, { deck: '国字', points: 5, seconds: 30 });
  const all = contents(folder);
  for (const secret of [AKI, GUILD, CHANNEL, '0.25', '[[']) assert.ok(!all.includes(secret), secret);
  assert.ok(all.includes('国字') && all.includes(sealWith(KEY).seal(AKI)), 'the test looks in the right place');
});

test('keeps refused writing that got the point after all, but only of those who agreed', (t) => {
  const folder = newFolder(t);
  const store = openStore(t, join(folder, 'suzuri.db'));
  store.choose(AKI, WRITING);
  const granted = { outcome: 'appealed', boxes } as const;
  store.save(GUILD, [answer(AKI), answer(BEN), answer(AKI, 2)]);
  store.save(GUILD, [answer(AKI, 1, granted)]);
  store.save(GUILD, [answer(BEN, 1, granted)]);
  store.save(GUILD, [answer(AKI, 2, { outcome: 'appealed' })]);
  const writing = { answers: ['匕首', '合口'], boxes };
  assert.deepEqual(store.refused, [writing]);
  assert.deepEqual(store.answersOf(AKI).map(({ outcome, writing }) => [outcome, writing]), [['appealed', writing], ['appealed', undefined]]);
  assert.deepEqual(store.answersOf(BEN).map(({ outcome, writing }) => [outcome, writing]), [['appealed', undefined]]);
  assert.equal(store.about(AKI).writing, 1);

  // They change their mind. What everybody has saved needs no note about them.
  store.choose(AKI, ANSWERS);
  assert.deepEqual(store.refused, []);
  assert.deepEqual(store.about(AKI), { ...store.about(AKI), answers: 2, writing: 0, saves: ANSWERS });
  store.choose('nobody', WRITING);
  store.choose('nobody', ANSWERS);
  assert.ok(!contents(folder).includes(sealWith(KEY).seal('nobody')));

  const local = openStore(t, join(newFolder(t), 'local.db'), WRITING);
  local.save(null, [answer('guest-1')]);
  local.save(null, [answer('guest-1', 1, granted)]);
  assert.equal(local.refused.length, 1);
});

test('saves nothing of someone who does not want it, even after they deleted everything', (t) => {
  const store = openStore(t, join(newFolder(t), 'suzuri.db'));
  store.save(GUILD, [answer(AKI), answer(BEN)]);
  store.choose(AKI, NOTHING);
  store.save(GUILD, [answer(AKI, 2), answer(BEN, 2)]);
  assert.deepEqual([store.about(AKI).answers, store.about(BEN).answers], [1, 2]);
  store.forget(AKI);
  store.save(GUILD, [answer(AKI, 3), answer(BEN, 3)]);
  assert.deepEqual(store.about(AKI), { answers: 0, since: null, writing: 0, saves: NOTHING });
  store.choose(AKI, ANSWERS);
  store.save(GUILD, [answer(AKI, 4)]);
  assert.equal(store.about(AKI).answers, 1);
});

test('leaves nothing of a player in any file, and does not bring an answer back', async (t) => {
  const folder = newFolder(t);
  const store = openStore(t, join(folder, 'suzuri.db'));
  const backups = new Backups(store, join(folder, 'backups'), (path) => new Store(path, KEY));
  store.choose(AKI, WRITING);
  for (let number = 1; number <= 300; number++) {
    store.save(GUILD, [answer(AKI, number, { quiz: `q${number % 7}` }), answer(BEN, number, { quiz: `q${number % 7}` })]);
    if (number === 100) backups.daily(new Date(NOW));
    if (number === 200) backups.daily(new Date(NOW + DAY));
  }
  store.save(GUILD, [answer(AKI, 300, { quiz: 'q6', outcome: 'appealed', boxes })]);
  const sealed = sealWith(KEY).seal(AKI);
  assert.ok(contents(folder).includes(sealed));

  await backups.change((store) => store.forget(AKI));
  assert.ok(!contents(folder).includes(sealed));
  for (const file of ['suzuri.db', 'backups/2027-01-01.db', 'backups/2027-01-02.db']) {
    const copy = openStore(t, join(folder, file));
    assert.deepEqual([copy.about(AKI).answers, copy.about(AKI).saves], [0, ANSWERS], file);
    assert.ok(copy.about(BEN).answers >= 100, file);
  }
  // Another player agrees only now that the answer was right.
  store.save(GUILD, [answer(AKI, 300, { quiz: 'q6', outcome: 'appealed', boxes })]);
  assert.equal(store.about(AKI).answers, 0);
});

test('deletes everything of players who have not played for a year, but not what they said no to', (t) => {
  const store = openStore(t, join(newFolder(t), 'suzuri.db'));
  const [gone, back, no, yes] = ['gone', 'back', 'no', 'yes'];
  store.save(GUILD, [answer(gone), answer(back), answer(no)], NOW);
  store.save(GUILD, [answer(back, 2)], NOW + DAY);
  store.choose(gone, WRITING);
  store.choose(no, NOTHING);
  store.choose(yes, WRITING);
  store.saveChannel('old', { deck: '国字', points: 5, seconds: 30 }, NOW);
  store.saveChannel('new', { deck: '国字', points: 5, seconds: 30 }, NOW + DAY);
  store.tidy(NOW + KEPT);
  assert.equal(store.about(gone).answers, 1);
  store.tidy(NOW + KEPT + 1);
  assert.deepEqual([gone, back, no, yes].map((id) => store.about(id).answers), [0, 2, 0, 0]);
  assert.deepEqual([gone, back, no, yes].map((id) => store.saves(id)), [ANSWERS, ANSWERS, NOTHING, WRITING]);
  assert.deepEqual([...store.channels.keys()], ['new']);
});

test('opens a file that a newer release has added to, but not one with another key', (t) => {
  const path = join(newFolder(t), 'suzuri.db');
  const store = openStore(t, path);
  assert.doesNotThrow(() => new Store(path, 'f'.repeat(64)).close(), 'nothing is in it yet');
  store.saveChannel(CHANNEL, { deck: '国字', points: 5, seconds: 30 });
  store.close();
  const newer = new DatabaseSync(path);
  for (const table of ['answers', 'channels', 'choices']) newer.exec(`ALTER TABLE ${table} ADD COLUMN extra TEXT`);
  newer.exec('PRAGMA user_version = 99');
  newer.close();

  const older = openStore(t, path);
  older.choose(AKI, WRITING);
  older.save(GUILD, [answer(AKI)]);
  older.save(GUILD, [answer(AKI, 1, { outcome: 'appealed', boxes })]);
  older.saveChannel(CHANNEL, { deck: '対類', points: 5, seconds: 30 });
  assert.equal(older.refused.length, 1);
  assert.equal(older.channels.get(CHANNEL)!.deck, '対類');
  older.close();
  assert.throws(() => new Store(path, 'f'.repeat(64)), /made with another STORE_KEY/);
});

test('changes nothing in a file that it is only to look into', (t) => {
  const folder = newFolder(t);
  const store = openStore(t, join(folder, 'suzuri.db'));
  store.save(GUILD, [answer(AKI)]);
  store.copyTo(join(folder, 'copy.db'));
  // As if this release knew a step that the file has not seen.
  new DatabaseSync(join(folder, 'copy.db')).exec('PRAGMA user_version = 0');
  const before = contents(folder);
  const copy = new Store(join(folder, 'copy.db'), KEY, ANSWERS, true);
  assert.deepEqual([copy.id, copy.check()], [store.id, 1]);
  copy.close();
  assert.deepEqual(contents(folder), before);
  assert.notEqual(openStore(t, join(folder, 'other.db')).id, store.id);
  writeFileSync(join(folder, 'empty.db'), '');
  assert.throws(() => new Store(join(folder, 'empty.db'), KEY, ANSWERS, true));
});

test('saves all answers to a question, or none', (t) => {
  const store = openStore(t, join(newFolder(t), 'suzuri.db'));
  assert.throws(() => store.save(GUILD, [answer(AKI), answer(BEN, 1, { time: 0.5 })]));
  assert.equal(store.check(), 0);
  store.save(GUILD, [answer(AKI), answer(BEN)]);
  assert.equal(store.check(), 2);
});

test('notices damage', (t) => {
  const path = join(newFolder(t), 'suzuri.db');
  const store = openStore(t, path);
  for (let number = 1; number <= 500; number++) store.save(GUILD, [answer(AKI, number)]);
  store.close();
  const file = readFileSync(path);
  writeFileSync(path, Buffer.concat([file.subarray(0, 40_000), Buffer.alloc(4096, 7), file.subarray(44_096)]));
  assert.throws(() => openStore(t, path).check());
});

test('makes one backup a day, and keeps the last 30', (t) => {
  const folder = newFolder(t);
  const store = openStore(t, join(folder, 'suzuri.db'));
  const copies = join(folder, 'backups');
  const backups = new Backups(store, copies, (path) => new Store(path, KEY));
  store.save(GUILD, [answer(AKI)]);
  // Left over from power cuts.
  for (const name of ['2027-01-01.db.new', '2026-12-31.db.new', '2027-01-02.db-journal']) writeFileSync(join(copies, name), 'half a fi');
  backups.daily(new Date(NOW));
  store.save(GUILD, [answer(AKI, 2)]);
  backups.daily(new Date(NOW + 60 * 60_000));
  assert.deepEqual(readdirSync(copies).filter((name) => name.startsWith('2027-01-01')), ['2027-01-01.db']);
  assert.equal(openStore(t, join(copies, '2027-01-01.db')).check(), 1);
  for (let day = 1; day <= 31; day++) backups.daily(new Date(NOW + day * DAY));
  const names = readdirSync(copies);
  assert.deepEqual([names.length, names[0], names.at(-1)], [30, '2027-01-03.db', '2027-02-01.db']);
  assert.equal(openStore(t, join(copies, '2027-02-01.db')).check(), 2);
});

test('keeps the old backups if a new one fails, and drops only a damaged one', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const folder = newFolder(t);
  const store = openStore(t, join(folder, 'suzuri.db'));
  const copies = join(folder, 'backups');
  const backups = new Backups(store, copies, (path) => new Store(path, KEY));
  store.save(GUILD, [answer(AKI)]);
  for (let day = 0; day < 30; day++) backups.daily(new Date(NOW + day * DAY));
  mkdirSync(join(copies, '2027-01-31.db.new/full'), { recursive: true });
  assert.throws(() => backups.daily(new Date(NOW + 30 * DAY)));
  assert.equal(readdirSync(copies).filter((name) => name.endsWith('.db')).length, 30);

  writeFileSync(join(copies, '2027-01-05.db'), 'no database at all, but long enough to be looked at'.repeat(20));
  await backups.change((store) => store.forget(AKI));
  assert.equal(logged.mock.callCount(), 1);
  assert.ok(!existsSync(join(copies, '2027-01-05.db')));
  assert.equal(openStore(t, join(copies, '2027-01-06.db')).about(AKI).answers, 0);
  await assert.rejects(
    backups.change(() => {
      throw new Error('a mistake in a later release');
    }),
  );
  assert.equal(readdirSync(copies).filter((name) => name.endsWith('.db')).length, 29);
});

test('can repeat a deletion that was cut off, and deletes from a backup that is made meanwhile', async (t) => {
  const folder = newFolder(t);
  const store = openStore(t, join(folder, 'suzuri.db'));
  const backups = new Backups(store, join(folder, 'backups'), (path) => new Store(path, KEY));
  store.save(GUILD, [answer(AKI), answer(BEN)]);
  for (let day = 0; day < 3; day++) backups.daily(new Date(NOW + day * DAY));
  let left = 2;
  const cutOff = backups.change((store) => {
    if (!left--) throw new Error('the disk is full');
    store.forget(AKI);
  });
  await assert.rejects(cutOff, /full/);
  assert.equal(store.about(AKI).answers, 1);

  const changed = backups.change((store) => store.forget(AKI));
  backups.daily(new Date(NOW + 3 * DAY));
  let isDone = false;
  void changed.then(() => (isDone = true));
  await backups.changing;
  assert.equal(isDone, true);
  assert.equal(readdirSync(join(folder, 'backups')).length, 4);
  assert.ok(!contents(folder).includes(sealWith(KEY).seal(AKI)));
  assert.equal(store.about(BEN).answers, 1);
});
