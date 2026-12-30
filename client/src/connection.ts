import { DiscordSDK } from '@discord/embedded-app-sdk';
import type { ToClient, ToServer } from '../../shared/protocol.ts';

const LONGEST_WAIT = 10_000;
const READY_LIMIT = 15_000;
const parameters = new URLSearchParams(location.search);

let sdk: DiscordSDK | null = null;

/**
 * Discord says once that it is ready. SDK 2.5.0 throws that message away if the
 * player has no avatar, and then waits forever, so listen for it here as well.
 */
const discordReady = new Promise<void>((resolve) => {
  addEventListener('message', ({ data }) => {
    if (Array.isArray(data) && data[0] === 1 && data[1]?.evt === 'READY') resolve();
  });
});

/** Prove who we are. Discord shows a permission prompt the first time. */
async function logIn(): Promise<ToServer> {
  // Discord adds frame_id to the URL. Without it, this is an ordinary browser tab.
  if (!parameters.has('frame_id')) return { type: 'guest', name: parameters.get('name') ?? '' };
  // Not built in, so that one build works for every app: Discord serves it from <client ID>.discordsays.com.
  const clientId = location.hostname.split('.', 1)[0]!;
  sdk ??= new DiscordSDK(clientId, { disableConsoleLogOverride: true });
  const tooSlow = new Promise((_, reject) => setTimeout(reject, READY_LIMIT, new Error('Discord did not answer')));
  await Promise.race([sdk.ready(), discordReady, tooSlow]);
  const { code } = await sdk.commands.authorize({
    client_id: clientId,
    response_type: 'code',
    state: '',
    prompt: 'none',
    scope: ['identify'],
  });
  return { type: 'join', code, instanceId: sdk.instanceId };
}

/** Stay connected to the quiz server, coming back by itself after a drop. */
export class Connection {
  readonly #onMessage: (message: ToClient) => void;
  readonly #onProblem: (message: string) => void;
  #socket: WebSocket | null = null;
  #session: string | null = null;
  #wait = 500;

  constructor(onMessage: (message: ToClient) => void, onProblem: (message: string) => void) {
    this.#onMessage = onMessage;
    this.#onProblem = onProblem;
    void this.#open();
  }

  send(message: ToServer): void {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
  }

  /** Come back over a new connection, because this one has gone quiet. */
  restart(): void {
    const socket = this.#socket;
    if (!socket) return;
    // The close event of a dead connection takes a minute to come.
    this.#socket = null;
    socket.close();
    this.#reopen();
  }

  #reopen(): void {
    this.#onProblem('Reconnecting…');
    setTimeout(() => void this.#open(), this.#wait);
    this.#wait = Math.min(this.#wait * 2, LONGEST_WAIT);
  }

  async #open(): Promise<void> {
    let hello: ToServer;
    try {
      hello = this.#session ? { type: 'resume', session: this.#session } : await logIn();
    } catch (error) {
      console.error(error);
      this.#onProblem('Discord login failed. Close the canvas and open it again.');
      return;
    }
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    this.#socket = socket;
    let refused = false;
    socket.addEventListener('open', () => socket.send(JSON.stringify(hello)));
    socket.addEventListener('message', (event) => {
      if (this.#socket !== socket) return;
      const message = JSON.parse(String(event.data)) as ToClient;
      if (message.type === 'welcome') {
        this.#session = message.session;
        this.#wait = 500;
      } else if (message.type === 'rejected') {
        // An expired session only needs a new login. Anything else is final.
        refused = this.#session === null;
        this.#session = null;
        if (refused) this.#onProblem(`${message.message}.`);
        socket.close();
        return;
      }
      this.#onMessage(message);
    });
    socket.addEventListener('close', () => {
      if (!refused && this.#socket === socket) this.#reopen();
    });
  }
}
