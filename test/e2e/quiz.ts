// For testing the built page in Chrome, against a quiz server with a deck of its own.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { createServer } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { chromium, type FrameLocator, type Page, type WebSocketRoute } from 'playwright-core';
import { build } from 'vite';
import type { ToClient } from '../../shared/protocol.ts';
import type { Summary } from '../../server/game.ts';
import { grade, toLines, type KanjiFile } from '../../server/grade.ts';
import type { Question } from '../../server/questions.ts';
import { startWeb } from '../../server/web.ts';
import { known, readBoxes, variants } from '../helpers.ts';

const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome-stable';
const APP = '123456789012345678';
const { kanji } = JSON.parse(readFileSync(new URL('../../data/kanji.json', import.meta.url), 'utf8')) as KanjiFile;

const DECK: Question[] = [
  { before: '高い', reading: 'やま', after: 'に登る', answers: ['山'], meaning: 'まわりより高い所' },
  { before: '朝早く', reading: 'がっこう', after: 'へ行く', answers: ['学校'], meaning: '学ぶ所' },
  { before: '', reading: 'さんりんしゃ', after: 'をこぐ', answers: ['三輪車'], meaning: '車輪が三つある乗り物' },
];

/** Discord's own page: a chat box, and the Activity in a frame. */
const discordPage = (player: string) => `<!doctype html><input id="chat">
<iframe src="https://${APP}.discordsays.com/?frame_id=${player}&instance_id=i&platform=desktop"
  style="width: 1500px; height: 650px; border: 0"></iframe>
<script>
  addEventListener('message', ({ data: [op, message], source, origin }) => {
    const reply = (body) => source.postMessage([1, body], origin);
    if (op === 0) {
      const config = { cdn_host: '', api_endpoint: '', environment: '' };
      const user = { id: '${player}', username: '${player}', discriminator: '0', avatar: null };
      reply({ cmd: 'DISPATCH', evt: 'READY', nonce: null, data: { v: 1, config, user } });
    } else if (message?.cmd === 'AUTHORIZE' && message.args.client_id === '${APP}') {
      reply({ cmd: 'AUTHORIZE', evt: null, nonce: message.nonce, data: { code: '${player}' } });
    }
  });
</script>`;

/** Stands in for Discord: its page, and the proxy that the Activity is loaded through. */
async function fakeDiscord(t: TestContext, quizPort: number): Promise<number> {
  const [keyFile, certFile] = [join(folder, 'key.pem'), join(folder, 'cert.pem')];
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=test', '-keyout', keyFile, '-out', certFile],
    { stdio: 'ignore' },
  );
  const proxy = createServer({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, (socket) => {
    socket.on('error', () => {});
    if ((socket as { servername?: string }).servername === 'discord.com') {
      socket.once('data', (request) => {
        const page = discordPage(/^GET \/(\w*)/.exec(String(request))?.[1] ?? '');
        socket.end(`HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: ${page.length}\r\nconnection: close\r\n\r\n${page}`);
      });
      return;
    }
    const quiz = connect(quizPort, '127.0.0.1');
    quiz.on('error', () => socket.destroy()).on('close', () => socket.destroy());
    socket.on('close', () => quiz.destroy());
    socket.pipe(quiz).pipe(socket);
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  t.after(() => proxy.close());
  return (proxy.address() as AddressInfo).port;
}

/** One player's window. */
export class Player {
  readonly page: Page;
  /** The quiz itself, which Discord shows in a frame. */
  readonly quiz: Page | FrameLocator;
  /** Every message from the server. */
  readonly received: ToClient[] = [];
  /** Every message to it, as text. */
  readonly sent: string[] = [];
  readonly #deck: readonly Question[];
  #socket: WebSocketRoute | null = null;
  #offline = false;
  #quiet = false;

  constructor(page: Page, quiz: Page | FrameLocator, deck: readonly Question[]) {
    this.page = page;
    this.quiz = quiz;
    this.#deck = deck;
  }

  /** Go through this object, so that the connection can be cut. */
  async watchConnection(): Promise<void> {
    await this.page.routeWebSocket(/\/ws$/, (socket) => {
      if (this.#offline) return void socket.close();
      const server = socket.connectToServer();
      this.#quiet = false;
      socket.onClose(() => server.close());
      socket.onMessage((message) => {
        this.sent.push(String(message));
        server.send(message);
      });
      server.onMessage((message) => {
        if (this.#quiet) return;
        this.received.push(JSON.parse(String(message)));
        socket.send(message);
      });
      this.#socket = socket;
    });
  }

  async goOffline(): Promise<void> {
    this.#offline = true;
    await this.#socket?.close();
    await this.see('#result', 'Reconnecting…');
  }

  /** Lose everything the server sends from now on, though the connection looks fine, until there is a new one. */
  goQuiet(): void {
    this.#quiet = true;
  }

  comeBack(): void {
    this.#offline = false;
  }

  /** Wait until the element says this. */
  async see(selector: string, text: string | RegExp): Promise<void> {
    try {
      await this.quiz.locator(selector, { hasText: text }).first().waitFor();
    } catch {
      const now = await this.quiz.locator(selector).first().textContent();
      throw new Error(`${selector} should say ${text}, not "${now}"`);
    }
  }

  async click(selector: string): Promise<void> {
    await this.quiz.locator(selector).click();
  }

  text(selector: string): Promise<string> {
    return this.quiz.locator(selector).innerText();
  }

  /** The answer to the question on show. The page itself must not know it yet. */
  async answer(): Promise<string> {
    const prompt = await this.quiz.locator('#prompt').textContent();
    return this.#deck.find((q) => q.before + q.reading + q.after === prompt)!.answers[0]!;
  }

  /** Where box `index` is on the screen. A small one becomes the large one first, as on a phone. */
  async box(index: number): Promise<{ x: number; y: number; width: number; height: number }> {
    const canvas = this.quiz.locator('#boxes canvas').nth(index);
    if ((await canvas.boundingBox())!.width < 60) await canvas.click();
    return (await canvas.boundingBox())!;
  }

  /** Write a word with a pen, one kanji in each box, in place of what is there. Leaves out stroke `without` of each. */
  async write(word: string, without = -1): Promise<void> {
    // Not a real click, which would give the quiz the keyboard before any writing.
    await this.quiz.locator('#clear').dispatchEvent('click');
    const devtools = await this.page.context().newCDPSession(this.page);
    for (const [i, character] of [...word].entries()) {
      const boxes = this.quiz.locator('#boxes canvas');
      while ((await boxes.count()) <= i) await this.click('#add');
      const box = await this.box(i);
      for (const stroke of kanji[character]!.toSpliced(without, without < 0 ? 0 : 1)) {
        const point = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', at: number) =>
          devtools.send('Input.dispatchMouseEvent', {
            type,
            x: box.x + (stroke[at]! / 109) * box.width,
            y: box.y + (stroke[at + 1]! / 109) * box.height,
            button: 'left',
            buttons: type === 'mouseReleased' ? 0 : 1,
            clickCount: 1,
            pointerType: 'pen',
            force: 0.5,
          });
        await point('mousePressed', 0);
        for (let at = 2; at < stroke.length; at += 2) await point('mouseMoved', at);
        await point('mouseReleased', stroke.length - 2);
      }
    }
    await devtools.detach();
  }
}

const folder = mkdtempSync(join(tmpdir(), 'suzuri-'));
process.on('exit', () => rmSync(folder, { recursive: true }));
const site = join(folder, 'site');
/** Once for all tests of a file. */
const built = build({
  configFile: false,
  root: fileURLToPath(new URL('../../client', import.meta.url)),
  logLevel: 'warn',
  build: { outDir: site, emptyOutDir: true },
});

export interface Options {
  deck?: Question[];
  points?: number;
  /** Time for one kanji. */
  seconds?: number;
  /** Play inside a stand-in for Discord, instead of ordinary tabs. */
  discord?: boolean;
}

/** Start a quiz and a browser, and clean everything up after the test. */
export async function startQuiz(t: TestContext, { deck = DECK, points = 2, seconds = 30, discord = false }: Options = {}) {
  await built;
  const results: Summary[] = [];
  const usual = { deck: '試し', points, seconds };
  const startServer = async (port: number) => {
    const web = startWeb({
      site,
      names: ['試し', '国字', '対類', '四字 mix'],
      usual,
      decks: (name) => (name === '四字 mix' ? ['国字', '対類'] : [name]).map((name) => ({ name, questions: deck })),
      read: (boxes) => readBoxes(toLines(boxes)),
      grade: (boxes, readings, { answers, mistake }, shown) =>
        grade(toLines(boxes), readings, answers, known, { mistake, variants, shown: toLines(shown) }),
      strokes: (character) => kanji[character] ?? [],
      identify: async (code) => ({ id: code, name: code, room: 'i', channelId: 'c', guildId: 'g' }),
      allowGuests: !discord,
      chosen: new Map(),
      onChosen: () => {},
      onAnswers: () => {},
      onOver: async (_, summary) => void results.push(summary),
      health: () => ({ version: 'test', bot: null }),
    });
    await new Promise<void>((resolve) => web.server.listen(port, '127.0.0.1', resolve));
    return web;
  };
  let web = await startServer(0);
  t.after(() => {
    web.server.closeAllConnections();
    web.server.close();
  });
  const { port } = web.server.address() as AddressInfo;
  /** Stop the server, and start a new one that knows nothing about its games. */
  async function restart(): Promise<void> {
    await web.stop(1000);
    web.server.closeAllConnections();
    web = await startServer(port);
  }

  const discordPort = discord ? await fakeDiscord(t, port) : 0;
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: discord
      ? [
          `--host-resolver-rules=MAP discord.com:443 127.0.0.1:${discordPort}, MAP *.discordsays.com:443 127.0.0.1:${discordPort}`,
          '--ignore-certificate-errors',
        ]
      : [],
  });
  t.after(() => browser.close());

  const problems: string[] = [];
  /** Open the quiz as someone new. */
  async function open(name: string, size = { width: 1540, height: 690 }): Promise<Player> {
    const page = await (await browser.newContext({ viewport: size })).newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', (error) => problems.push(error.message));
    const player = new Player(page, discord ? page.frameLocator('iframe') : page, deck);
    await player.watchConnection();
    await page.goto(discord ? `https://discord.com/${name}` : `http://127.0.0.1:${port}/?name=${encodeURIComponent(name)}`);
    return player;
  }
  /** As if someone had used /kakitori. */
  const choose = (deck: string, by: string) => web.choose('c', { ...usual, deck }, by, 'g');
  return { open, restart, choose, results, problems };
}
