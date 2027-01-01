import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { Store } from './store.ts';

const MOST_KEPT = 30;
/** SQLite's codes for a damaged file, and for one that is no database. */
const DAMAGED = [11, 26];

/** The store, and a copy of it for each of the last days. */
export class Backups {
  readonly store: Store;
  readonly #folder: string;
  readonly #open: (path: string) => Store;
  /** Until every change so far is through. */
  changing: Promise<unknown> = Promise.resolve();

  /** `open` opens one of the copies. */
  constructor(store: Store, folder: string, open: (path: string) => Store) {
    this.store = store;
    this.#folder = folder;
    this.#open = open;
    mkdirSync(folder, { recursive: true });
  }

  /** Delete what is too old, and make the copy of this day (UTC), unless there is one. */
  daily(now = new Date()): void {
    const path = join(this.#folder, `${now.toISOString().slice(0, 10)}.db`);
    if (existsSync(path)) return;
    this.store.tidy(now.getTime());
    const unfinished = `${path}.new`;
    rmSync(unfinished, { force: true });
    this.store.copyTo(unfinished);
    renameSync(unfinished, path);
    // Only now, so that there is always a good one. Names start with the day, also of what a crash has left.
    const oldest = this.#names.slice(-MOST_KEPT)[0]!;
    for (const name of readdirSync(this.#folder)) if (name < oldest) rmSync(join(this.#folder, name));
  }

  /**
   * Change every copy, and then the store in the same way, so that a deletion leaves nothing
   * behind. If that is cut off, the store still has everything, and the player can try again.
   */
  change(change: (store: Store) => void): Promise<void> {
    const changed = this.#change(change);
    this.changing = Promise.allSettled([this.changing, changed]);
    return changed;
  }

  async #change(change: (store: Store) => void): Promise<void> {
    const done = new Set<string>();
    // daily() can make another one in the meantime.
    for (let name; (name = this.#names.find((name) => !done.has(name))); done.add(name)) {
      const path = join(this.#folder, name);
      let copy: Store | undefined;
      try {
        copy = this.#open(path);
        change(copy);
      } catch (error) {
        // Anything else, such as a full disk, must not cost all the copies.
        if (!DAMAGED.includes((error as { errcode?: number }).errcode! & 0xff)) throw error;
        console.error(`Deleting the backup ${name}, because it is damaged:`, error);
        rmSync(path);
      } finally {
        copy?.close();
      }
      // Each takes a moment, so let the quizzes go on in between.
      await nextTurn();
    }
    change(this.store);
  }

  /** The copies, oldest first. */
  get #names(): string[] {
    return readdirSync(this.#folder).filter((name) => name.endsWith('.db')).sort();
  }
}
