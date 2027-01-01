import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket, WebSocketServer } from 'ws';
import type { FlatStroke, Settings, ToClient, ToServer } from '../shared/protocol.ts';
import { type Answer, Game, type GameOptions, type Summary } from './game.ts';
import { readMessage } from './messages.ts';
import type { Reading } from './reader.ts';

export interface Identity {
  id: string;
  name: string;
  /** Players with the same room share a game. */
  room: string;
  channelId: string | null;
  /** The Discord server, or null for direct messages. */
  guildId: string | null;
}

export interface WebOptions extends Pick<GameOptions, 'decks' | 'grade' | 'strokes'> {
  /** The folder with the built page. */
  site: string;
  /** The names of the decks and mixes to choose from. */
  names: readonly string[];
  /** The settings of a channel until somebody there chooses others. */
  usual: Settings;
  /** What was chosen last in each channel, before this server started. */
  chosen: ReadonlyMap<string, Settings>;
  /** Somebody has chosen other settings for a channel of a Discord server. */
  onChosen: (channelId: string, settings: Settings) => void;
  /** Have the network look at each box. */
  read: (boxes: FlatStroke[][]) => Promise<Reading[]>;
  /** Check a player's Discord login. Throws if it isn't valid. */
  identify: (code: string, instanceId: string) => Promise<Identity>;
  /** Let anyone in without Discord. Only for testing on your own machine. */
  allowGuests: boolean;
  /** How everyone who plays did on a question, in which Discord server. See GameOptions. */
  onAnswers: (guildId: string | null, answers: Answer[]) => void;
  /** Done once the scores are posted. */
  onOver: (channelId: string | null, summary: Summary) => Promise<void>;
  /** `bot` is whether it is connected to Discord, or null if there is none. */
  health: () => { version: string; bot: boolean | null };
}

/** What /kakitori has to know about the quizzes. */
export interface Quizzes {
  /** The settings of a quiz that is being played in this channel, or that somebody there is about to start. */
  current: (channelId: string) => Settings | null;
  /** Use new settings in this channel. Returns those of a quiz that goes on first. */
  choose: (channelId: string, settings: Settings, by: string, guildId: string | null) => Settings | null;
}

export interface Web extends Quizzes {
  server: Server;
  /** End every quiz, wait until the scores are posted or `limit` ms have passed, and disconnect everyone. */
  stop: (limit: number) => Promise<void>;
}

interface Room {
  game: Game;
  channelId: string | null;
  guildId: string | null;
  /** Every open connection, and whose it is. */
  sockets: Map<WebSocket, string>;
  /** When each player may submit again. */
  freeAt: Map<string, number>;
  /** Connections that have yet to send what was written when the time ran out. */
  owing: Set<WebSocket>;
  /** How many of those each player has had graded for this question. */
  lasts: Map<string, number>;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};
const LOGIN_LIMIT = 20_000;
const PING_EVERY = 30_000;
const SUBMIT_GAP = 500;
/** Somebody may have the canvas open on several devices, but not on any number of them. */
const MOST_LASTS = 3;
/** In bytes. */
const MOST_WAITING = 1 << 20;

export function startWeb(options: WebOptions): Web {
  // Only files that exist now can be served, so paths can't lead anywhere else.
  const files = new Map<string, { body: Buffer; type: string }>();
  for (const entry of readdirSync(options.site, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const url = path.slice(options.site.length).replaceAll('\\', '/').replace(/^\/*/, '/');
    const type = TYPES[extname(path)] ?? 'application/octet-stream';
    files.set(url === '/index.html' ? '/' : url, { body: readFileSync(path), type });
  }

  const server = createServer((request, response) => {
    // Not new URL(), which throws for paths such as //.
    const path = request.url!.split('?', 1)[0]!;
    if (path === '/healthz' && request.method === 'GET') {
      const { version, bot } = options.health();
      const games = [...rooms.values()].filter(({ game }) => game.playing).length;
      response.writeHead(bot === false ? 503 : 200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(JSON.stringify({ version, games, bot }));
      return;
    }
    const file = files.get(path);
    if (!file || (request.method !== 'GET' && request.method !== 'HEAD')) {
      response.writeHead(404).end('Not found');
      return;
    }
    // Vite puts a hash of the content in the names of these.
    const cache = path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    response.writeHead(200, { 'content-type': file.type, 'cache-control': cache });
    response.end(request.method === 'HEAD' ? undefined : file.body);
  });

  const rooms = new Map<string, Room>();
  /** What was chosen last in each channel. */
  const chosen = new Map<string | null, Settings>(options.chosen);
  /** Lets a player whose connection dropped come back without logging in again. */
  const sessions = new Map<string, Identity>();
  let guests = 0;
  /** Scores that are being posted. */
  const posts = new Set<Promise<void>>();
  let stopping = false;

  function openRoom({ room: key, channelId, guildId }: Identity): Room {
    const existing = rooms.get(key);
    if (existing) return existing;
    const sockets: Room['sockets'] = new Map();
    const sendAll = (message: ToClient) => {
      for (const socket of sockets.keys()) send(socket, message);
    };
    const game = new Game({
      ...options,
      settings: () => chosen.get(channelId) ?? options.usual,
      onChange: () => sendAll({ type: 'game', game: room.game.view() }),
      onTimeUp: (number) => {
        room.owing = new Set(sockets.keys());
        room.lasts.clear();
        sendAll({ type: 'time up', number });
        if (!sockets.size) game.finish(number);
      },
      onReveal: (writing) => {
        room.owing.clear();
        sendAll({ type: 'writing', writing });
      },
      onAnswers: (answers) => options.onAnswers(guildId, answers),
      onOver: (summary) => {
        const { review } = room.game;
        if (review) sendAll({ type: 'review', questions: review });
        const post: Promise<void> = options
          .onOver(channelId, summary)
          .catch((error) => console.error('Could not post the scores:', error))
          .finally(() => posts.delete(post));
        posts.add(post);
      },
      onEmpty: () => {
        rooms.delete(key);
        for (const [session, identity] of sessions) if (identity.room === key) sessions.delete(session);
      },
    });
    const room: Room = { game, channelId, guildId, sockets, freeAt: new Map(), owing: new Set(), lasts: new Map() };
    rooms.set(key, room);
    return room;
  }

  const sockets = new WebSocketServer({ server, path: '/ws', maxPayload: 1 << 20 });
  // It repeats the server's own errors, which are for whoever started the server.
  sockets.on('error', () => {});
  sockets.on('connection', (socket) => {
    let player: { id: string; room: Room } | null = null;
    let loggingIn = false;
    let refused = false;
    let alive = true;
    let newest: ToServer | null = null;

    const tooSlow = setTimeout(() => !player && socket.close(), LOGIN_LIMIT);
    const pings = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      socket.ping();
    }, PING_EVERY);
    socket.on('pong', () => (alive = true));

    function enter(identity: Identity, session: string): void {
      if (socket.readyState !== WebSocket.OPEN) return;
      // Not rejected, so that the page tries again and finds the next server.
      if (stopping) return socket.close();
      const room = openRoom(identity);
      player = { id: identity.id, room };
      sessions.set(session, identity);
      send(socket, { type: 'welcome', session, you: identity.id, decks: options.names });
      const { writing, review } = room.game;
      if (writing) send(socket, { type: 'writing', writing });
      if (review) send(socket, { type: 'review', questions: review });
      room.sockets.set(socket, identity.id);
      room.game.join(identity.id, identity.name);
      const hint = room.game.hintOf(identity.id);
      if (hint) send(socket, { type: 'hint', ...hint });
      if (room.game.closing) {
        room.owing.add(socket);
        send(socket, { type: 'time up', number: room.game.number });
      }
    }

    /** Turn someone away. They need a new connection to try again. */
    function reject(message: string): void {
      refused = true;
      send(socket, { type: 'rejected', message });
      socket.close();
    }

    async function submit({ id, room }: { id: string; room: Room }, number: number, boxes: FlatStroke[][]): Promise<void> {
      // The network runs on this thread, so no timer can end the question
      // meanwhile. If it ever moves elsewhere, note first when answers came.
      const readings = await options.read(boxes);
      const grade = room.game.submit(id, number, boxes, readings);
      if (grade) send(socket, { type: 'graded', number, answer: grade.answer, readAs: grade.readAs });
    }

    /** This connection owes nothing more. */
    function settle(room: Room, number = room.game.number): void {
      if (room.owing.delete(socket) && !room.owing.size) room.game.finish(number);
    }

    async function handle(message: ToServer): Promise<void> {
      if (player) {
        const { id, room } = player;
        if (message.type === 'start') {
          if (!stopping) room.game.start(id);
        } else if (message.type === 'misses') {
          if (!stopping) room.game.startMisses(id);
        } else if (message.type === 'choose') {
          const settings = { ...room.game.settings, ...message.settings };
          // Not while somebody else has just pressed Start.
          if (!room.game.playing && options.names.includes(settings.deck)) {
            choose(room.channelId, settings, id, room.guildId);
          }
        } else if (message.type === 'look') {
          // Drawings are large, so don't let more and more of them wait to be sent.
          const drawings = socket.bufferedAmount < MOST_WAITING && room.game.drawings(message.number);
          if (drawings) send(socket, { type: 'drawings', number: message.number, ...drawings });
        } else if (message.type === 'end') room.game.end();
        else if (message.type === 'give up') room.game.giveUp(id, message.number);
        else if (message.type === 'ready') room.game.ready(id, message.number);
        else if (message.type === 'appeal') room.game.appeal(id, message.number);
        else if (message.type === 'agree') room.game.agree(id, message.number, message.player);
        else if (message.type === 'hint') {
          const hint = room.game.hint(id, message.number);
          if (!hint) return;
          // Only to this player, who may have the canvas open on another device too.
          for (const [other, owner] of room.sockets) if (owner === id) send(other, { type: 'hint', ...hint });
        } else if (message.type === 'submit') {
          // Grading takes a moment, so one player can't hog the server. Of the
          // answers that come too soon, only the newest is graded.
          for (let wait; (wait = (room.freeAt.get(id) ?? 0) - Date.now()) > 0; ) {
            if (message !== newest) return;
            await sleep(Math.min(wait, SUBMIT_GAP));
          }
          room.freeAt.set(id, Infinity);
          try {
            await submit(player, message.number, message.boxes);
          } finally {
            room.freeAt.set(id, Date.now() + SUBMIT_GAP);
          }
        } else if (message.type === 'last' && room.owing.has(socket)) {
          // Only once for each question, so however soon after another answer.
          const lasts = room.lasts.get(id) ?? 0;
          try {
            if (message.boxes.length && lasts < MOST_LASTS && !room.game.isGraded(id, message.boxes)) {
              room.lasts.set(id, lasts + 1);
              await submit(player, message.number, message.boxes);
            }
          } finally {
            settle(room, message.number);
          }
        }
        return;
      }

      if (refused) return;
      if (message.type === 'resume') {
        const identity = sessions.get(message.session);
        if (identity) enter(identity, message.session);
        else reject('The quiz restarted');
      } else if (message.type === 'guest') {
        if (!options.allowGuests) return reject('Open this from Discord with /kakitori');
        const id = `guest-${++guests}`;
        const name = message.name.trim().slice(0, 32) || `Guest ${guests}`;
        enter({ id, name, room: 'local', channelId: null, guildId: null }, randomUUID());
      } else if (message.type === 'join') {
        loggingIn = true;
        try {
          enter(await options.identify(message.code, message.instanceId), randomUUID());
        } catch (error) {
          console.error('Login failed:', error);
          reject('Discord login failed. Close the canvas and open it again');
        }
        loggingIn = false;
      }
    }

    // One message at a time, in the order they came.
    let queue = Promise.resolve();
    socket.on('message', (data) => {
      const message = readMessage(String(data));
      if (!message || loggingIn) return;
      if (message.type === 'submit') newest = message;
      queue = queue
        .then(() => handle(message))
        .catch((error) => console.error(`Could not handle "${message.type}":`, error));
    });

    socket.on('error', (error) => console.error('Connection problem:', error.message));
    socket.on('close', () => {
      clearTimeout(tooSlow);
      clearInterval(pings);
      if (!player) return;
      const { id, room } = player;
      room.sockets.delete(socket);
      settle(room);
      // The same person may still have it open on another device.
      if (![...room.sockets.values()].includes(id)) room.game.leave(id);
    });
  });

  async function stop(limit: number): Promise<void> {
    stopping = true;
    server.close();
    for (const { game } of rooms.values()) game.end();
    await Promise.race([Promise.all(posts), sleep(limit, undefined, { ref: false })]);
    if (posts.size) console.error('Some scores could not be posted in time');
    for (const socket of sockets.clients) socket.close();
  }

  const gamesIn = (channelId: string | null) =>
    [...rooms.values()].filter((room) => room.channelId === channelId).map(({ game }) => game);

  function choose(channelId: string | null, settings: Settings, by: string, guildId: string | null): Settings | null {
    chosen.set(channelId, settings);
    // A channel for direct messages would say who chose them.
    if (channelId && guildId) options.onChosen(channelId, settings);
    const goingOn = gamesIn(channelId).map((game) => game.settingsChosen(by));
    return goingOn.find((settings) => settings) ?? null;
  }

  return {
    server,
    stop,
    current: (channelId) => {
      const games = gamesIn(channelId);
      // Those that everyone has left stay for a moment, in case somebody comes back.
      const here = games.filter((game) => !game.empty);
      const game = here.find((game) => game.playing) ?? games.find((game) => game.playing) ?? here[0];
      return game?.settings ?? null;
    },
    choose,
  };
}

function send(socket: WebSocket, message: ToClient): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}
