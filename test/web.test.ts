import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { WebSocket } from 'ws';
import type { ToClient } from '../shared/protocol.ts';
import { readMessage } from '../server/messages.ts';
import { startWeb, type WebOptions } from '../server/web.ts';

async function start(t: TestContext, options: Partial<WebOptions> = {}): Promise<number> {
  const site = mkdtempSync(join(tmpdir(), 'kakitori-'));
  writeFileSync(join(site, 'index.html'), 'page');
  const server = startWeb({
    site,
    questions: () => [{ before: '', reading: 'アイクチ', after: 'に鍔', answers: ['匕首'], meaning: '意味' }],
    settings: () => ({ deck: '諺', points: 5, seconds: 60 }),
    grade: () => ({ answer: null, readAs: '？' }),
    strokes: () => [],
    identify: async (code) => {
      if (code !== 'good') throw new Error('bad code');
      return { id: '1', name: 'Aki', room: 'r', channelId: 'c' };
    },
    allowGuests: false,
    onOver: () => {},
    ...options,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(site, { recursive: true });
  });
  return (server.address() as AddressInfo).port;
}

async function connect(t: TestContext, port: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const received: ToClient[] = [];
  socket.on('message', (data) => received.push(JSON.parse(String(data))));
  await new Promise((resolve) => socket.once('open', resolve));
  t.after(() => socket.terminate());
  const wait = async <T extends ToClient['type']>(type: T, check = (_: Extract<ToClient, { type: T }>) => true) => {
    for (let i = 0; i < 200; i++) {
      const found = received.find((m) => m.type === type && check(m as Extract<ToClient, { type: T }>));
      if (found) return found as Extract<ToClient, { type: T }>;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`No "${type}" message arrived`);
  };
  return { socket, received, wait, send: (message: unknown) => socket.send(JSON.stringify(message)) };
}

test('serves only the built page', async (t) => {
  const port = await start(t);
  const status = async (path: string) => (await fetch(`http://127.0.0.1:${port}${path}`)).status;
  assert.equal(await status('/?frame_id=1'), 200);
  for (const path of ['/.env', '/%2e%2e/.env', '/data/kanji.json', '/data/decks/%E5%9B%BD%E5%AD%97.json', '/server/index.ts']) {
    assert.equal(await status(path), 404, path);
  }
});

test('turns away guests and bad logins', async (t) => {
  t.mock.method(console, 'error', () => {});
  const port = await start(t);
  for (const hello of [{ type: 'guest', name: 'x' }, { type: 'join', code: 'bad', instanceId: 'i' }, { type: 'resume', session: 'x' }]) {
    const player = await connect(t, port);
    player.send({ type: 'start' });
    player.send(hello);
    await player.wait('rejected');
    assert.ok(!player.received.some((message) => message.type === 'game'), hello.type);
  }
});

test('runs a game, hides the answer, and survives nonsense', async (t) => {
  const port = await start(t);
  const player = await connect(t, port);
  player.send({ type: 'join', code: 'good', instanceId: 'i' });
  const { session } = await player.wait('welcome');
  player.socket.send('not json');
  player.send({ type: 'submit', number: 1, boxes: 'x' });
  player.send({ type: 'start' });
  await player.wait('game', (message) => message.game.phase === 'question');
  player.send({ type: 'submit', number: 1, boxes: [[[0.1, 0.2, 0.3, 0.4]]] });
  await player.wait('graded');
  assert.ok(!JSON.stringify(player.received).includes('匕首'));

  player.socket.terminate();
  const again = await connect(t, port);
  again.send({ type: 'resume', session });
  const back = await again.wait('game', (message) => message.game.players[0]!.connected);
  assert.equal(back.game.phase, 'question');
  assert.equal(back.game.players.length, 1);
});

test('refuses malformed drawings', () => {
  const read = (boxes: unknown) => readMessage(JSON.stringify({ type: 'submit', number: 1, boxes }));
  assert.ok(read([[[0, 0, 1, 1]]]));
  for (const boxes of [[], [[]], [[[]]], [[[1]]], [[[1, 'x']]], [[[1, null]]], Array(6).fill([[0, 0]]), null]) {
    assert.equal(read(boxes), null, JSON.stringify(boxes));
  }
});
