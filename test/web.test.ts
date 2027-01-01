import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect as openSocket, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { WebSocket } from 'ws';
import type { ToClient } from '../shared/protocol.ts';
import { readMessage } from '../server/messages.ts';
import { startWeb, type WebOptions } from '../server/web.ts';

async function startAll(t: TestContext, options: Partial<WebOptions> = {}) {
  const site = mkdtempSync(join(tmpdir(), 'kakitori-'));
  writeFileSync(join(site, 'index.html'), 'page');
  mkdirSync(join(site, 'assets'));
  writeFileSync(join(site, 'assets/index-BqXk1a2b.js'), 'script');
  const { server, ...web } = startWeb({
    site,
    names: ['諺', '国字', '対類'],
    usual: { deck: '諺', points: 5, seconds: 60 },
    decks: (name) => [
      { name, questions: [{ before: '', reading: 'アイクチ', after: 'に鍔', answers: ['匕首'], meaning: '意味' }] },
    ],
    read: async () => [],
    grade: () => ({ answer: null, readAs: '？' }),
    strokes: () => [],
    identify: async (code) => {
      if (code !== 'good') throw new Error('bad code');
      return { id: '1', name: 'Aki', room: 'r', channelId: 'c', guildId: 'g' };
    },
    allowGuests: false,
    chosen: new Map(),
    onChosen: () => {},
    onAnswers: () => {},
    onOver: async () => {},
    health: () => ({ version: 'v1', bot: true }),
    ...options,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(site, { recursive: true });
  });
  return { port: (server.address() as AddressInfo).port, ...web };
}

const start = async (t: TestContext, options?: Partial<WebOptions>) => (await startAll(t, options)).port;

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

test('lets browsers keep the hashed files, but not the page', async (t) => {
  const port = await start(t);
  const cache = async (path: string) => (await fetch(`http://127.0.0.1:${port}${path}`)).headers.get('cache-control');
  assert.equal(await cache('/'), 'no-cache');
  assert.equal(await cache('/assets/index-BqXk1a2b.js'), 'public, max-age=31536000, immutable');
});

test('says how it is doing', async (t) => {
  let bot: boolean | null = true;
  const port = await start(t, { health: () => ({ version: 'v1', bot }) });
  const health = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return [response.status, await response.json()];
  };
  const player = await connect(t, port);
  player.send({ type: 'join', code: 'good', instanceId: 'i' });
  await player.wait('welcome');
  assert.deepEqual(await health(), [200, { version: 'v1', games: 0, bot: true }]);
  player.send({ type: 'start' });
  await player.wait('game', (message) => message.game.phase === 'question');
  bot = false;
  assert.deepEqual(await health(), [503, { version: 'v1', games: 1, bot: false }]);
  player.send({ type: 'end' });
  await player.wait('game', (message) => message.game.phase === 'over');
  bot = null;
  assert.deepEqual(await health(), [200, { version: 'v1', games: 0, bot: null }]);
});

const rules = (deck: string) => ({ deck, points: 5, seconds: 60 });

test('passes the settings of a channel on to its quiz', async (t) => {
  const { port, current, choose } = await startAll(t, {
    identify: async (channel) => ({ id: '1', name: 'Aki', room: channel, channelId: channel, guildId: 'g' }),
  });
  assert.equal(current('c'), null);
  const [player, elsewhere] = [await connect(t, port), await connect(t, port)];
  player.send({ type: 'join', code: 'c', instanceId: 'i' });
  await player.wait('welcome');
  assert.equal(choose('c', rules('国字'), 'x', 'g'), null);
  await player.wait('game', ({ game }) => game.phase === 'lobby' && game.settings.deck === '国字');
  elsewhere.send({ type: 'join', code: 'd', instanceId: 'i' });
  assert.equal((await elsewhere.wait('game')).game.settings.deck, '諺', 'another channel');
  assert.equal(current('c')?.deck, '国字');
  player.send({ type: 'start' });
  await player.wait('game', ({ game }) => game.phase === 'question');
  assert.equal(current('c')?.deck, '国字');
  player.send({ type: 'give up', number: 1 });
  await player.wait('game', ({ game }) => game.phase === 'reveal');
  assert.equal(choose('d', rules('対類'), '1', 'g'), null);
  await elsewhere.wait('game', ({ game }) => game.settings.deck === '対類');
  assert.equal(player.received.some((m) => m.type === 'game' && !!m.game.next), false, 'chosen elsewhere');
  assert.equal(choose('c', rules('対類'), 'x', 'g')?.deck, '国字');
  await player.wait('game', ({ game }) => game.next?.deck === '対類');
  assert.equal(current('c')?.deck, '国字', 'still the one that is being played');
  assert.equal(choose('c', rules('対類'), '1', 'g'), null);
  await player.wait('game', ({ game }) => game.phase === 'over' && game.settings.deck === '対類');
});

test('remembers what was chosen in a channel, but not in direct messages', async (t) => {
  const saved: unknown[] = [];
  const { port, choose } = await startAll(t, {
    chosen: new Map([['c', rules('国字')]]),
    onChosen: (...choice) => saved.push(choice),
    identify: async (code) => ({ id: '1', name: 'Aki', room: code, channelId: code, guildId: code === 'c' ? 'g' : null }),
  });
  const [inServer, direct] = [await connect(t, port), await connect(t, port)];
  inServer.send({ type: 'join', code: 'c', instanceId: 'i' });
  direct.send({ type: 'join', code: 'd', instanceId: 'i' });
  assert.equal((await inServer.wait('game')).game.settings.deck, '国字');
  assert.equal((await direct.wait('game')).game.settings.deck, '諺');

  for (const player of [inServer, direct]) player.send({ type: 'choose', settings: { points: 7 } });
  for (const player of [inServer, direct]) await player.wait('game', ({ game }) => game.settings.points === 7);
  choose('d', rules('対類'), '1', null);
  await direct.wait('game', ({ game }) => game.settings.deck === '対類');
  choose('e', rules('対類'), '1', 'g');
  assert.deepEqual(saved, [['c', { ...rules('国字'), points: 7 }], ['e', rules('対類')]]);
});

test('says in which server somebody answered', async (t) => {
  const answered: unknown[] = [];
  const port = await start(t, { onAnswers: (guildId, [answer]) => answered.push([guildId, answer!.player, answer!.outcome]) });
  const player = await connect(t, port);
  player.send({ type: 'join', code: 'good', instanceId: 'i' });
  await player.wait('welcome');
  player.send({ type: 'start' });
  player.send({ type: 'give up', number: 1 });
  await player.wait('game', ({ game }) => game.phase === 'reveal');
  assert.deepEqual(answered, [['g', '1', 'gave up']]);
});

test('lets everyone in the canvas choose the next quiz, but only from what there is', async (t) => {
  const { port, current } = await startAll(t, { identify: async (id) => ({ id, name: id, room: 'r', channelId: 'c', guildId: 'g' }) });
  const [aki, ben] = [await connect(t, port), await connect(t, port)];
  for (const [player, code] of [[aki, 'aki'], [ben, 'ben']] as const) player.send({ type: 'join', code, instanceId: 'i' });
  assert.deepEqual((await aki.wait('welcome')).decks, ['諺', '国字', '対類']);
  await ben.wait('welcome');
  const settings = { deck: '国字', points: 7, seconds: 45 };
  aki.send({ type: 'choose', settings: { ...settings, misses: 3 } });
  await ben.wait('game', ({ game }) => game.settings.deck === '国字');
  assert.deepEqual(current('c'), settings);
  // At the same time, so neither knows yet what the other has chosen.
  aki.send({ type: 'choose', settings: { deck: '対類' } });
  ben.send({ type: 'choose', settings: { points: 9 } });
  await aki.wait('game', ({ game }) => game.settings.deck === '対類' && game.settings.points === 9);
  aki.send({ type: 'choose', settings });
  aki.send({ type: 'choose', settings: { ...settings, deck: 'なし' } });
  aki.send({ type: 'start' });
  aki.send({ type: 'choose', settings: { ...settings, deck: '対類' } });
  aki.send({ type: 'give up', number: 1 });
  const { game } = await aki.wait('game', ({ game }) => game.players.some(({ status }) => status === 'gave up'));
  assert.deepEqual([game.phase, game.settings, game.next], ['question', settings, null]);
});

test('shows a quiz that is over to everyone, also to somebody who comes back', async (t) => {
  const port = await start(t, { strokes: () => [[0, 0, 9, 9]] });
  const player = await connect(t, port);
  player.send({ type: 'join', code: 'good', instanceId: 'i' });
  const { session } = await player.wait('welcome');
  player.send({ type: 'start' });
  player.send({ type: 'submit', number: 1, boxes: [[[0, 0, 1, 1]]] });
  await player.wait('graded');
  player.send({ type: 'look', number: 1 });
  player.send({ type: 'end' });
  const { questions } = await player.wait('review');
  assert.deepEqual(questions.map(({ number, answers, solvedBy }) => [number, answers, solvedBy]), [[1, ['匕首'], []]]);
  assert.ok(!player.received.some(({ type }) => type === 'drawings'), 'not before it is over');

  player.socket.terminate();
  const again = await connect(t, port);
  again.send({ type: 'resume', session });
  assert.deepEqual((await again.wait('review')).questions, questions);
  for (const number of [2, 1]) again.send({ type: 'look', number });
  const { type, ...drawings } = await again.wait('drawings');
  assert.deepEqual(drawings, {
    number: 1,
    models: [...'匕首'].map((kanji) => ({ kanji, strokes: [[0, 0, 9, 9]] })),
    writing: [{ id: '1', boxes: [[[0, 0, 1, 1]]], readAs: '？' }],
  });
  again.send({ type: 'misses' });
  await again.wait('game', ({ game }) => game.phase === 'question' && game.settings.misses === 1);
});

test('does not pile up drawings for somebody who does not take them', async (t) => {
  const port = await start(t);
  const player = await connect(t, port);
  player.send({ type: 'join', code: 'good', instanceId: 'i' });
  player.send({ type: 'start' });
  player.send({ type: 'submit', number: 1, boxes: [[Array.from({ length: 9000 }, (_, i) => (i % 97) / 97)]] });
  await player.wait('graded');
  player.send({ type: 'end' });
  await player.wait('review');
  player.send({ type: 'look', number: 1 });
  const { length } = JSON.stringify(await player.wait('drawings'));
  assert.ok(length > 30_000);
  player.socket.pause();
  for (let i = 0; i < 2000; i++) player.send({ type: 'look', number: 1 });
  player.send({ type: 'start' });
  // Once this is answered, so is everything before it.
  const other = await connect(t, port);
  other.send({ type: 'join', code: 'good', instanceId: 'i' });
  await other.wait('game', ({ game }) => game.phase === 'question');
  player.socket.resume();
  await player.wait('game', ({ game }) => game.number === 2);
  const count = player.received.filter(({ type }) => type === 'drawings').length;
  assert.ok(count * length < 20_000_000, `${count} drawings of ${length} bytes`);
});

test('survives paths that are not valid URLs', async (t) => {
  const port = await start(t);
  // fetch() would tidy these up, so write the request by hand.
  for (const path of ['//', '///', '/\\', '//[', 'http://']) {
    const reply = await new Promise<string>((resolve, reject) => {
      const socket = openSocket(port, '127.0.0.1', () => socket.end(`GET ${path} HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n`));
      let text = '';
      socket.on('data', (data) => (text += data)).on('end', () => resolve(text)).on('error', reject);
    });
    assert.match(reply, /^HTTP\/1.1 404 /, path);
  }
});

test('turns away guests and bad logins', { timeout: 10_000 }, async (t) => {
  t.mock.method(console, 'error', () => {});
  const port = await start(t);
  for (const hello of [{ type: 'guest', name: 'x' }, { type: 'join', code: 'bad', instanceId: 'i' }, { type: 'resume', session: 'x' }]) {
    const player = await connect(t, port);
    player.send({ type: 'start' });
    player.send(hello);
    await player.wait('rejected');
    assert.ok(!player.received.some((message) => message.type === 'game'), hello.type);
    if (player.socket.readyState !== WebSocket.CLOSED) await once(player.socket, 'close');
  }
});

test('keeps going when a message causes an error', { timeout: 10_000 }, async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  let broken = true;
  const port = await start(t, {
    decks: (name) => {
      if (broken) throw new Error('no such deck');
      return [{ name, questions: [{ before: '', reading: 'アイクチ', after: '', answers: ['匕首'], meaning: '' }] }];
    },
  });
  const player = await connect(t, port);
  player.send({ type: 'join', code: 'good', instanceId: 'i' });
  await player.wait('welcome');
  player.send({ type: 'start' });
  for (let i = 0; !logged.mock.callCount(); i++) {
    if (i > 200) throw new Error('Nothing was logged');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  broken = false;
  player.send({ type: 'start' });
  await player.wait('game', (message) => message.game.phase === 'question');
});

test('grades one answer at a time from each player, and of those that come too soon the newest', async (t) => {
  const graded: number[] = [];
  const port = await start(t, {
    grade: (boxes) => {
      graded.push(boxes[0]![0]![0]!);
      // Grading holds everything up for a while.
      const end = Date.now() + 100;
      while (Date.now() < end);
      return { answer: null, readAs: '？' };
    },
  });
  const [desk, tablet] = [await connect(t, port), await connect(t, port)];
  desk.send({ type: 'join', code: 'good', instanceId: 'i' });
  const { session } = await desk.wait('welcome');
  tablet.send({ type: 'resume', session });
  await tablet.wait('welcome');
  desk.send({ type: 'start' });
  await tablet.wait('game', (message) => message.game.phase === 'question');
  const started = Date.now();
  for (let i = 1; i <= 4; i++) desk.send({ type: 'submit', number: 1, boxes: [[[i, 0]]] });
  for (let i = 5; i <= 8; i++) tablet.send({ type: 'submit', number: 1, boxes: [[[i, 0]]] });
  for (let i = 0; graded.length < 3 && i < 200; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  tablet.send({ type: 'give up', number: 1 });
  await desk.wait('game', (message) => message.game.phase === 'reveal');
  assert.equal(graded[0], 1);
  assert.deepEqual(graded.slice(1).sort(), [4, 8]);
  assert.ok(Date.now() - started > 1000, 'half a second between them');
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

test('counts an answer that is followed at once by giving up', async (t) => {
  const port = await start(t, {
    read: () => new Promise((resolve) => setTimeout(resolve, 20, [])),
    grade: () => ({ answer: '匕首', readAs: '匕首' }),
  });
  const player = await connect(t, port);
  player.send({ type: 'join', code: 'good', instanceId: 'i' });
  player.send({ type: 'start' });
  await player.wait('game', (message) => message.game.phase === 'question');
  player.send({ type: 'submit', number: 1, boxes: [[[0.1, 0.2, 0.3, 0.4]]] });
  player.send({ type: 'give up', number: 1 });
  const { game } = await player.wait('game', (message) => message.game.phase === 'reveal');
  assert.equal(game.players[0]!.score, 1);
});

test('waits for unsent writing from everyone once the time is up', { timeout: 10_000 }, async (t) => {
  let ids = 0;
  const port = await start(t, {
    usual: { deck: '諺', points: 5, seconds: -9.95 },
    identify: async () => ({ id: String(++ids), name: `Player ${ids}`, room: 'r', channelId: 'c', guildId: 'g' }),
    grade: (boxes) => ({ answer: boxes[0]![0]![0] === 1 ? '匕首' : null, readAs: '匕' }),
  });
  const enter = async () => {
    const player = await connect(t, port);
    player.send({ type: 'join', code: 'good', instanceId: 'i' });
    await player.wait('welcome');
    return player;
  };
  const [aki, ben, chika] = [await enter(), await enter(), await enter()];
  aki.send({ type: 'last', number: 1, boxes: [[[1, 1]]] });
  aki.send({ type: 'start' });
  aki.send({ type: 'last', number: 1, boxes: [[[1, 1]]] });
  aki.send({ type: 'submit', number: 1, boxes: [[[0, 0]]] });
  for (const player of [aki, ben, chika]) await player.wait('time up', ({ number }) => number === 1);
  const phase = (player: typeof aki) => player.received.filter((message) => message.type === 'game').at(-1)!.game.phase;
  // Straight after another answer, which would be too soon for an ordinary one.
  aki.send({ type: 'last', number: 1, boxes: [[[1, 1]]] });
  await aki.wait('graded', ({ answer }) => answer === '匕首');
  assert.deepEqual(aki.received.filter(({ type }) => type === 'graded').length, 2, 'only the one that was asked for');
  aki.send({ type: 'last', number: 1, boxes: [] });
  ben.send({ type: 'last', number: 1, boxes: [] });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(phase(ben), 'question', 'Chika has not answered');
  chika.socket.terminate();
  const { game } = await ben.wait('game', ({ game }) => game.phase === 'reveal');
  assert.deepEqual(game.players.map(({ status }) => status), ['correct', 'writing', 'writing']);
  const { writing } = await ben.wait('writing');
  assert.deepEqual(writing, [{ id: '1', boxes: [[[1, 1]]], readAs: '匕' }]);
});

/** A question whose time runs out at once, with a player on several connections. */
async function startClosing(t: TestContext, devices: number) {
  const graded: number[] = [];
  const port = await start(t, {
    usual: { deck: '諺', points: 5, seconds: -9.95 },
    grade: (boxes) => {
      graded.push(boxes[0]![0]![0]!);
      return { answer: null, readAs: '？' };
    },
  });
  const first = await connect(t, port);
  first.send({ type: 'join', code: 'good', instanceId: 'i' });
  const { session } = await first.wait('welcome');
  const comeBack = async () => {
    const device = await connect(t, port);
    device.send({ type: 'resume', session });
    await device.wait('welcome');
    return device;
  };
  const all = [first];
  while (all.length < devices) all.push(await comeBack());
  first.send({ type: 'start' });
  await Promise.all(all.map((device) => device.wait('time up')));
  return { graded, all, comeBack };
}

test('asks somebody who comes back just then for their unsent writing as well', { timeout: 10_000 }, async (t) => {
  const { graded, all, comeBack } = await startClosing(t, 2);
  all[1]!.socket.terminate();
  const again = await comeBack();
  await again.wait('time up', ({ number }) => number === 1);
  again.send({ type: 'last', number: 1, boxes: [[[7, 7]]] });
  await again.wait('graded');
  all[0]!.send({ type: 'last', number: 1, boxes: [] });
  await again.wait('game', ({ game }) => game.phase === 'reveal');
  assert.deepEqual(graded, [7]);
});

test('grades unsent writing from a few devices of one player, but not from any number', { timeout: 10_000 }, async (t) => {
  const { graded, all } = await startClosing(t, 8);
  for (const [i, device] of all.entries()) device.send({ type: 'last', number: 1, boxes: [[[i, i]]] });
  await all[0]!.wait('game', ({ game }) => game.phase === 'reveal');
  assert.equal(graded.length, 3);
});

test('does not grade the same writing again when the time is up', { timeout: 10_000 }, async (t) => {
  const { graded, all } = await startClosing(t, 2);
  for (const device of all) device.send({ type: 'last', number: 1, boxes: [[[3, 3]]] });
  await all[0]!.wait('game', ({ game }) => game.phase === 'reveal');
  assert.deepEqual(graded, [3]);
});

test('names the quiz that is being played, not one that everyone has left', async (t) => {
  let room = 'r';
  const { port, current, choose } = await startAll(t, {
    identify: async () => ({ id: '1', name: 'Aki', room, channelId: 'c', guildId: 'g' }),
  });
  const play = async () => {
    const player = await connect(t, port);
    player.send({ type: 'join', code: 'good', instanceId: 'i' });
    await player.wait('welcome');
    player.send({ type: 'start' });
    await player.wait('game', ({ game }) => game.phase === 'question');
    return player;
  };
  const old = await play();
  old.socket.terminate();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(current('c')?.deck, '諺', 'somebody may come back');
  choose('c', rules('国字'), 'x', 'g');
  room = 's';
  await play();
  assert.equal(current('c')?.deck, '国字');
});

test('lets a player go on after the network fails', async (t) => {
  t.mock.method(console, 'error', () => {});
  let broken = true;
  const port = await start(t, { read: async () => (broken ? Promise.reject(new Error('no memory')) : []) });
  const player = await connect(t, port);
  player.send({ type: 'join', code: 'good', instanceId: 'i' });
  await player.wait('welcome');
  player.send({ type: 'start' });
  player.send({ type: 'submit', number: 1, boxes: [[[0.1, 0.2, 0.3, 0.4]]] });
  await new Promise((resolve) => setTimeout(resolve, 600));
  broken = false;
  player.send({ type: 'submit', number: 1, boxes: [[[0.1, 0.2, 0.3, 0.4]]] });
  await player.wait('graded');
});

test('passes on a request for the point, and the agreement', async (t) => {
  const answered: unknown[] = [];
  const port = await start(t, {
    allowGuests: true,
    onAnswers: (guildId, answers) => {
      answered.push(...answers.map(({ player, outcome, boxes }) => [guildId, player, outcome, boxes]));
    },
  });
  const [aki, ben] = [await connect(t, port), await connect(t, port)];
  aki.send({ type: 'guest', name: 'Aki' });
  const { you } = await aki.wait('welcome');
  ben.send({ type: 'guest', name: 'Ben' });
  await ben.wait('welcome');
  aki.send({ type: 'start' });
  await ben.wait('game', (message) => message.game.phase === 'question');
  const boxes = [[[0.12345, 0.2, 0.3, 0.4]], [[0.1, 0.2, 0.3, 0.4]]];
  aki.send({ type: 'submit', number: 1, boxes });
  for (const player of [aki, ben]) player.send({ type: 'give up', number: 1 });
  await aki.wait('game', (message) => message.game.phase === 'reveal');

  aki.send({ type: 'appeal', number: '1' });
  aki.send({ type: 'appeal', number: 1 });
  await ben.wait('game', (message) => message.game.players.some(({ id, appealing }) => id === you && appealing));
  ben.send({ type: 'agree', number: 1 });
  ben.send({ type: 'agree', number: 1, player: { id: you } });
  ben.send({ type: 'agree', number: 1, player: you });
  for (const player of [aki, ben]) {
    await player.wait('game', (message) => message.game.players.some(({ id, score }) => id === you && score === 1));
  }
  assert.deepEqual(answered.slice(1), [[null, 'guest-2', 'gave up', undefined], [null, you, 'appealed', boxes]]);
});

test('sends a hint to every device of the player who asked, and to nobody else', async (t) => {
  const strokes = [[0, 0, 109, 109], [1, 1, 2, 2], [3, 3, 4, 4]];
  const port = await start(t, {
    identify: async (code) => ({ id: code, name: code, room: 'r', channelId: 'c', guildId: 'g' }),
    strokes: () => strokes,
  });
  const [aki, tablet, ben] = [await connect(t, port), await connect(t, port), await connect(t, port)];
  aki.send({ type: 'join', code: 'aki', instanceId: 'i' });
  const { session } = await aki.wait('welcome');
  tablet.send({ type: 'resume', session });
  ben.send({ type: 'join', code: 'ben', instanceId: 'i' });
  await ben.wait('welcome');
  aki.send({ type: 'start' });
  await tablet.wait('game', (message) => message.game.phase === 'question');
  for (const number of [undefined, '1', 0, 2]) aki.send({ type: 'hint', number });
  aki.send({ type: 'hint', number: 1 });
  const first = { type: 'hint', number: 1, boxes: [strokes.slice(0, 1), strokes.slice(0, 1)] };
  for (const device of [aki, tablet]) assert.deepEqual(await device.wait('hint'), first);

  aki.socket.terminate();
  tablet.socket.terminate();
  const again = await connect(t, port);
  again.send({ type: 'resume', session });
  assert.deepEqual(await again.wait('hint'), first);
  assert.equal(again.received.at(-1)!.type, 'hint', 'after the game, which empties the boxes');
  again.send({ type: 'hint', number: 1 });
  const two = { ...first, boxes: [strokes.slice(0, 2), strokes.slice(0, 2)] };
  assert.deepEqual(await again.wait('hint', ({ boxes }) => boxes[0]!.length === 2), two);

  await ben.wait('game', (message) => message.game.players.some(({ hints }) => hints === 2));
  const received = JSON.stringify(ben.received);
  for (const secret of ['"boxes"', '109', '匕首']) assert.ok(!received.includes(secret), secret);
});

test('stops once the scores are posted, and lets nobody start or join meanwhile', { timeout: 10_000 }, async (t) => {
  let posted = () => {};
  const scores: number[] = [];
  let logIn = () => {};
  const { port, stop } = await startAll(t, {
    onOver: (_, { standings }) => {
      scores.push(...standings.map(({ score }) => score));
      return new Promise((resolve) => (posted = resolve));
    },
    grade: () => ({ answer: '匕首', readAs: '匕首' }),
    identify: async (code) => {
      if (code === 'slow') await new Promise<void>((resolve) => (logIn = resolve));
      return { id: code, name: code, room: 'r', channelId: 'c', guildId: 'g' };
    },
  });
  const [aki, ben, late] = [await connect(t, port), await connect(t, port), await connect(t, port)];
  aki.send({ type: 'join', code: 'aki', instanceId: 'i' });
  await aki.wait('welcome');
  aki.send({ type: 'start' });
  await aki.wait('game', (message) => message.game.phase === 'question');
  aki.send({ type: 'submit', number: 1, boxes: [[[0.1, 0.2, 0.3, 0.4]]] });
  await aki.wait('graded');
  ben.send({ type: 'join', code: 'slow', instanceId: 'i' });
  await new Promise((resolve) => setTimeout(resolve, 20));

  let stopped = false;
  const stopping = stop(5000).then(() => (stopped = true));
  await aki.wait('game', (message) => message.game.phase === 'over');
  assert.deepEqual(scores, [1]);
  aki.received.length = 0;
  aki.send({ type: 'start' });
  logIn();
  late.send({ type: 'join', code: 'late', instanceId: 'i' });
  await Promise.all([ben, late].map(({ socket }) => once(socket, 'close')));
  // The page takes a rejection as final, and would not come back.
  assert.deepEqual([...ben.received, ...late.received], []);
  await assert.rejects(fetch(`http://127.0.0.1:${port}/`));
  assert.deepEqual(aki.received, []);
  assert.equal(aki.socket.readyState, WebSocket.OPEN);
  assert.equal(stopped, false);

  posted();
  await Promise.all([stopping, once(aki.socket, 'close')]);
  assert.deepEqual(aki.received, []);
});

test('stops even if the scores cannot be posted', { timeout: 10_000 }, async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  for (const onOver of [() => new Promise<void>(() => {}), async () => Promise.reject(new Error('HTTP 500'))]) {
    const { port, stop } = await startAll(t, { onOver });
    const player = await connect(t, port);
    player.send({ type: 'join', code: 'good', instanceId: 'i' });
    player.send({ type: 'start' });
    await player.wait('game', (message) => message.game.phase === 'question');
    player.send({ type: 'give up', number: 1 });
    await player.wait('game', (message) => message.game.phase === 'reveal');
    await Promise.all([stop(50), once(player.socket, 'close')]);
  }
  assert.equal(logged.mock.callCount(), 2);
});

test('refuses malformed settings', () => {
  const read = (settings: unknown) => readMessage(JSON.stringify({ type: 'choose', settings }));
  const good = { deck: '国字', points: 50, seconds: 15 };
  assert.deepEqual(read({ ...good, more: 1 }), { type: 'choose', settings: good });
  for (const bad of [{ deck: 1 }, { deck: undefined }, { points: 0 }, { points: 51 }, { points: 1.5 }, { points: '5' }, { seconds: 14 }, { seconds: 301 }, { seconds: null }]) {
    const { [Object.keys(bad)[0] as keyof typeof good]: _, ...others } = good;
    assert.deepEqual(read({ ...good, ...bad }), { type: 'choose', settings: others }, JSON.stringify(bad));
  }
  for (const settings of [null, 'x', undefined]) assert.equal(read(settings), null);
});

test('refuses malformed requests for the point', () => {
  const read = (message: unknown) => readMessage(JSON.stringify(message));
  assert.deepEqual(read({ type: 'appeal', number: 1, more: 1 }), { type: 'appeal', number: 1 });
  assert.deepEqual(read({ type: 'agree', number: 1, player: 'a', more: 1 }), { type: 'agree', number: 1, player: 'a' });
  for (const message of [
    { type: 'appeal' },
    { type: 'appeal', number: '1' },
    { type: 'agree', number: 1 },
    { type: 'agree', player: 'a' },
    { type: 'agree', number: null, player: 'a' },
    { type: 'agree', number: 1, player: 1 },
    { type: 'agree', number: 1, player: ['a'] },
    { type: 'agree', number: 1, player: 'a'.repeat(501) },
  ]) {
    assert.equal(read(message), null, JSON.stringify(message));
  }
});

test('refuses malformed drawings', () => {
  const read = (boxes: unknown) => readMessage(JSON.stringify({ type: 'submit', number: 1, boxes }));
  assert.ok(read([[[0, 0, 1, 1]]]));
  for (const boxes of [[], [[]], [[[]]], [[[1]]], [[[1, 'x']]], [[[1, null]]], Array(6).fill([[0, 0]]), null]) {
    assert.equal(read(boxes), null, JSON.stringify(boxes));
  }
});
