// Runs the real server and scripts, in a copy of the project with a deck of its own.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import type { Answer } from '../server/game.ts';
import { ANSWERS, LOCAL_KEY, Store } from '../server/store.ts';
import type { ToClient, ToServer } from '../shared/protocol.ts';

const project = fileURLToPath(new URL('..', import.meta.url));

function copyProject(t: TestContext): string {
  const folder = mkdtempSync(join(tmpdir(), 'suzuri-'));
  t.after(() => rmSync(folder, { recursive: true }));
  for (const name of ['package.json', 'server', 'shared', 'scripts']) {
    cpSync(join(project, name), join(folder, name), { recursive: true });
  }
  for (const name of ['data/decks', 'dist']) mkdirSync(join(folder, name), { recursive: true });
  for (const name of ['node_modules', 'data/kanji.json', 'data/variants.json', 'data/classes.json', 'data/model']) {
    symlinkSync(join(project, name), join(folder, name));
  }
  writeFileSync(join(folder, 'dist/index.html'), 'page');
  const question = { before: '高い', reading: 'やま', after: 'に登る', answers: ['山'], meaning: '' };
  writeFileSync(join(folder, 'data/decks/試し.json'), JSON.stringify({ name: '試し', source: '試し', questions: [question] }));
  return folder;
}

/** Run a program of the copy, with nothing but these variables in its environment. */
function run(t: TestContext, folder: string, args: string[], env: Record<string, string>) {
  const child = spawn(process.execPath, args, { cwd: folder, env });
  t.after(() => child.kill('SIGKILL'));
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (output += data));
  const says = async (text: string) => {
    for (let i = 0; !output.includes(text); i++) {
      if (i > 1000 || child.exitCode !== null) throw new Error(`"${text}" was not printed, only:\n${output}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  return { child, says, ended: once(child, 'close'), output: () => output };
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

test('runs under systemd: address, health, saved writing and a clean stop', { timeout: 20_000 }, async (t) => {
  const folder = copyProject(t);
  const state = join(folder, 'state');
  mkdirSync(state);
  writeFileSync(join(folder, 'version'), 'abc123\n');
  const port = await freePort();
  const { child, says, ended } = run(t, folder, ['server/index.ts', '--local'], {
    HOST: '127.0.0.1',
    PORT: String(port),
    STATE_DIRECTORY: state,
  });
  await says(`Listening on http://127.0.0.1:${port}`);
  const health = await fetch(`http://127.0.0.1:${port}/healthz`);
  assert.deepEqual([health.status, await health.json()], [200, { version: 'abc123', games: 0, bot: null }]);

  // One player gives a wrong answer, and gets the point after all.
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const send = (message: ToServer) => socket.send(JSON.stringify(message));
  const boxes = [[[0.1, 0.1, 0.9, 0.9]]];
  socket.on('open', () => send({ type: 'guest', name: 'Aki' }));
  socket.on('message', (data) => {
    const message = JSON.parse(String(data)) as ToClient;
    if (message.type === 'graded') send({ type: 'give up', number: 1 });
    if (message.type !== 'game') return;
    const { phase, players } = message.game;
    if (phase === 'lobby') send({ type: 'start' });
    else if (phase === 'question' && players[0]!.status === 'writing') send({ type: 'submit', number: 1, boxes });
    else if (phase === 'reveal' && !players[0]!.appealed) send({ type: 'appeal', number: 1 });
    else if (phase === 'reveal') child.kill('SIGTERM');
  });
  assert.deepEqual(await ended, [0, null]);
  await says('final scores** (試し, first to 5)\n1. <@guest-1>: 1');
  const store = new Store(join(state, 'local.db'), LOCAL_KEY);
  t.after(() => store.close());
  assert.deepEqual(store.refused, [{ answers: ['山'], boxes }]);
  assert.deepEqual(store.about('guest-1').answers, 1);
});

/** Everything that the bot needs. */
const CREDENTIALS = { VITE_DISCORD_CLIENT_ID: '1', DISCORD_CLIENT_SECRET: 's', DISCORD_TOKEN: 't', STORE_KEY: 'ab'.repeat(32) };

test('starts only with the key that fits, and backs up what is saved at once', { timeout: 20_000 }, async (t) => {
  const folder = copyProject(t);
  // Discord must not hear of this.
  writeFileSync(join(folder, 'offline.js'), "import { Client } from 'discord.js';\nClient.prototype.login = async () => '';\n");
  const start = async (env: Record<string, string>) => {
    const port = String(await freePort());
    return run(t, folder, ['--import', './offline.js', 'server/index.ts'], { HOST: '127.0.0.1', PORT: port, STATE_DIRECTORY: folder, ...env });
  };
  const { STORE_KEY, ...others } = CREDENTIALS;
  const without = await start(others);
  assert.deepEqual(await without.ended, [1, null]);
  await assert.rejects(without.says('Listening'), /Missing from \.env: STORE_KEY\. See \.env\.example\./);

  const store = new Store(join(folder, 'suzuri.db'), STORE_KEY);
  store.saveChannel('c', { deck: '試し', points: 5, seconds: 30 });
  store.close();
  const wrong = await start({ ...others, STORE_KEY: 'cd'.repeat(32) });
  assert.deepEqual(await wrong.ended, [1, null]);
  await assert.rejects(wrong.says('Listening'), /Could not open .*suzuri\.db: it was made with another STORE_KEY\. See "What is saved"/);
  assert.equal(existsSync(join(folder, 'backups')), false);

  const right = await start(CREDENTIALS);
  await right.says('Listening');
  const [backup, ...more] = readdirSync(join(folder, 'backups'));
  assert.match(backup!, /^\d{4}-\d\d-\d\d\.db$/);
  assert.deepEqual(more, []);
  const copy = new Store(join(folder, 'backups', backup!), STORE_KEY);
  assert.deepEqual([...copy.channels.keys()], ['c']);
  copy.close();
});

test('fetches the newest backup, but never in place of a better one', async (t) => {
  const folder = copyProject(t);
  const bin = join(folder, 'bin');
  const backups = join(folder, 'backups');
  const saved = join(folder, 'data/backup.db');
  for (const path of [bin, backups]) mkdirSync(path);
  writeFileSync(join(bin, 'ssh'), '#!/bin/sh\n[ "$1" = suzuri ] && exec sh -c "$2"\n', { mode: 0o755 });
  writeFileSync(join(bin, 'doas'), `#!/bin/sh\nexec $(echo "$@" | sed "s|/var/lib/suzuri/backups|${backups}|")\n`, { mode: 0o755 });
  const { STORE_KEY } = CREDENTIALS;
  const fetchBackup = async (key = STORE_KEY) => {
    const { ended, output } = run(t, folder, ['scripts/get-backup.ts'], { PATH: `${bin}:${process.env.PATH}`, STORE_KEY: key });
    const [status] = await ended;
    return [status, output()];
  };
  const question = { before: '高い', reading: 'やま', after: 'に登る', answers: ['山'], meaning: '' };
  const store = new Store(join(folder, 'suzuri.db'), STORE_KEY);
  const play = (player: string, answers: number) => {
    for (let number = 1; number <= answers; number++) {
      const answer: Answer = { player, quiz: 'q', number, players: 1, kind: 'quiz', deck: '試し', question, outcome: 'right', tries: 1, hints: 0, time: 1 };
      store.save('g', [answer]);
    }
  };
  /** The name of the backup of a day, counted from today. */
  const day = (offset: number) => new Date(Date.now() + offset * 24 * 60 * 60_000).toISOString().slice(0, 10);
  const backUp = (offset: number, from = store) => {
    rmSync(join(backups, `${day(offset)}.db`), { force: true });
    from.copyTo(join(backups, `${day(offset)}.db`));
  };
  const now = (offset: number, answers: number) => [0, `data/backup.db is now the backup of ${day(offset)}, with ${answers} answers.\n`];

  assert.deepEqual(await fetchBackup(), [1, 'There is no backup on the server yet.\n']);
  play('1', 2);
  backUp(-4);
  play('2', 8);
  backUp(-3);
  writeFileSync(join(backups, `${day(-2)}.db.new`), 'unfinished');
  assert.deepEqual(await fetchBackup(), now(-3, 10));
  assert.deepEqual(await fetchBackup(), [1, `The server has made no backup since ${day(-3)}. Its log says why: journalctl -u suzuri\n`]);
  // Somebody has deleted most of them.
  store.forget('2');
  backUp(0);
  assert.deepEqual(await fetchBackup(), now(0, 2));
  assert.deepEqual(await fetchBackup(), [0, ''], 'the same one');

  const another = new Store(join(folder, 'another.db'), STORE_KEY);
  backUp(1, another);
  another.close();
  assert.match(String((await fetchBackup())[1]), /^The server has started a new file since data\/backup\.db was fetched, so that stays/);
  writeFileSync(join(backups, `${day(1)}.db`), 'cut off');
  assert.match(String((await fetchBackup())[1]), /on the server is no good: .*stays as it was/);
  backUp(1);
  play('3', 1);
  backUp(1);
  assert.match(String((await fetchBackup('cd'.repeat(32)))[1]), /no good: it was made with another STORE_KEY/);
  store.close();
  const kept = new Store(saved, STORE_KEY, ANSWERS, true);
  t.after(() => kept.close());
  assert.equal(kept.check(), 2);
  assert.deepEqual(readdirSync(join(folder, 'data')).filter((name) => name.startsWith('backup')), ['backup.db']);
});
