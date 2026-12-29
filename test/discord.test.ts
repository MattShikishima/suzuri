import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Client } from 'discord.js';
import { Bot, formatResults, identify } from '../server/discord.ts';
import type { Question } from '../server/questions.ts';

const credentials = { clientId: 'app', clientSecret: 'secret', token: 'token' };

/** Stand in for Discord. `usersByAttempt` is who it lists each time we ask. */
function fakeDiscord(t: TestContext, usersByAttempt: string[][]) {
  const calls: { url: string; init: RequestInit }[] = [];
  let attempt = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith('/oauth2/token')) return Response.json({ access_token: 'access' });
    if (url.endsWith('/users/@me')) return Response.json({ id: '1', username: 'aki', global_name: 'Aki' });
    const users = usersByAttempt[Math.min(attempt++, usersByAttempt.length - 1)]!;
    return Response.json({ users, location: { channel_id: 'channel' } });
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
  });
  assert.equal(String(calls[0]!.init.body), 'client_id=app&client_secret=secret&grant_type=authorization_code&code=code');
  assert.equal(calls.at(-1)!.url, 'https://discord.com/api/v10/applications/app/activity-instances/i-1');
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
  const long = Array(40).fill({ question: { ...question, after: '長'.repeat(200) }, solvedBy: ['1'], hinted: ['1'] });
  assert.ok(formatResults({ settings, standings, questions: long }).length <= 2000);
});

test('stays up when Discord has a problem', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  t.mock.method(Client.prototype, 'login', async function (this: Client) {
    const commands = { create: async () => Promise.reject(new Error('HTTP 503')) };
    this.emit('clientReady', { user: { tag: 'suzuri#0' }, application: { commands } } as unknown as Client<true>);
    this.emit('error', new Error('connection lost'));
    return '';
  });
  await new Bot(['諺']).start('token');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(logged.mock.callCount(), 2);
});
