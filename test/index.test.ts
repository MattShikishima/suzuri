// Runs the real server and scripts, in a copy of the project with a deck of its own.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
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
  return { child, says, ended: once(child, 'close') };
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
  assert.deepEqual(JSON.parse(readFileSync(join(state, 'samples/refused.jsonl'), 'utf8')), { answers: ['山'], boxes });
});

test('fetches saved writing without losing any', async (t) => {
  const folder = copyProject(t);
  const bin = join(folder, 'bin');
  const saved = join(folder, 'data/samples/refused.jsonl');
  mkdirSync(bin);
  writeFileSync(join(folder, 'server.jsonl'), '{"on":"both"}\n{"on":"server"}\n');
  writeFileSync(join(bin, 'ssh'), '#!/bin/sh\necho "$@" > ssh.txt\nexec cat server.jsonl\n', { mode: 0o755 });
  const fetchSamples = async () => {
    const { ended } = run(t, folder, ['scripts/get-samples.ts'], { PATH: `${bin}:${process.env.PATH}` });
    return (await ended)[0];
  };

  assert.equal(await fetchSamples(), 0);
  assert.equal(readFileSync(saved, 'utf8'), '{"on":"both"}\n{"on":"server"}\n');
  assert.equal(readFileSync(join(folder, 'ssh.txt'), 'utf8'), 'suzuri doas cat /var/lib/suzuri/samples/refused.jsonl\n');

  writeFileSync(saved, '{"on":"PC"}\n{"on":"both"}\n');
  for (let i = 0; i < 2; i++) {
    assert.equal(await fetchSamples(), 0);
    assert.equal(readFileSync(saved, 'utf8'), '{"on":"PC"}\n{"on":"both"}\n{"on":"server"}\n');
  }

  writeFileSync(join(bin, 'ssh'), '#!/bin/sh\necho \'{"half\'\nexit 255\n');
  assert.equal(await fetchSamples(), 1);
  assert.equal(readFileSync(saved, 'utf8'), '{"on":"PC"}\n{"on":"both"}\n{"on":"server"}\n');
});
