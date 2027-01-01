import { randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { FlatStroke, Settings } from '../shared/protocol.ts';
import type { Answer } from './game.ts';
import { sealWith, type Seal } from './seal.ts';

/**
 * Each step brings an older file up to date. Only ever add to what is there, and give new columns
 * a default: a release that doesn't work is replaced by the one before, which then has to get by
 * with the newer file.
 *
 * Everything that Discord told us (`player`, `guild` and `channel` are IDs) is sealed, as its
 * terms require, and so is handwriting.
 */
const STEPS = [
  `CREATE TABLE answers (
     player BLOB NOT NULL,
     quiz TEXT NOT NULL,
     number INTEGER NOT NULL,
     players INTEGER NOT NULL,
     kind TEXT NOT NULL,
     guild BLOB,
     deck TEXT NOT NULL,
     question TEXT NOT NULL,
     asked TEXT NOT NULL,
     at INTEGER NOT NULL,
     outcome TEXT NOT NULL,
     tries INTEGER NOT NULL,
     hints INTEGER NOT NULL,
     time INTEGER,
     writing BLOB,
     PRIMARY KEY (player, quiz, number)
   ) STRICT, WITHOUT ROWID;
   CREATE TABLE channels (
     channel BLOB PRIMARY KEY,
     deck TEXT NOT NULL,
     points INTEGER NOT NULL,
     seconds INTEGER NOT NULL,
     at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE choices (
     player BLOB PRIMARY KEY,
     saves INTEGER NOT NULL
   ) STRICT;`,
];

/**
 * Everything of a player is deleted this long after their last answer, and the settings of a
 * channel this long after somebody chose them.
 */
export const KEPT = 365 * 24 * 60 * 60_000;

/** For testing on your own machine. It is public, so it protects nothing. */
export const LOCAL_KEY = '0'.repeat(64);

/** What a player lets Suzuri save: nothing, their answers, or also their writing when it was wrongly refused. */
export const NOTHING = 0;
export const ANSWERS = 1;
export const WRITING = 2;
export type Saves = typeof NOTHING | typeof ANSWERS | typeof WRITING;

/** Writing that was wrongly refused, and what it was meant to be. */
export interface Refused {
  answers: string[];
  mistake?: string;
  boxes: FlatStroke[][];
}

/** What Suzuri knows about a player. */
export interface About {
  answers: number;
  /** When the first of them was given. */
  since: number | null;
  /** How many of them have writing. */
  writing: number;
  saves: Saves;
}

/** Everything that Suzuri remembers, in one SQLite file. */
export class Store {
  readonly #db: DatabaseSync;
  readonly #seal: Seal['seal'];
  readonly #open: Seal['open'];
  readonly #usually: Saves;

  /** `usually` is what to save of players who haven't chosen. With `readOnly`, not even an older file is changed. */
  constructor(path: string, key: string, usually: Saves = ANSWERS, readOnly = false) {
    ({ seal: this.#seal, open: this.#open } = sealWith(key));
    this.#usually = usually;
    this.#db = new DatabaseSync(path, { timeout: 2000, readOnly });
    const { user_version: done } = this.#db.prepare('PRAGMA user_version').get() as { user_version: number };
    // Copies keep this number, so it tells whether two files were once the same.
    if (!done && !readOnly) this.#db.exec(`PRAGMA application_id = ${randomInt(1, 2 ** 31)}`);
    for (let i = done; i < STEPS.length && !readOnly; i++) {
      this.#atOnce(() => this.#db.exec(`${STEPS[i]} PRAGMA user_version = ${i + 1}`));
    }
    const sealed = this.#db
      .prepare('SELECT player AS id FROM answers UNION ALL SELECT player FROM choices UNION ALL SELECT channel FROM channels LIMIT 1')
      .get() as { id: Uint8Array } | undefined;
    try {
      if (sealed) this.#open(sealed.id);
    } catch {
      this.close();
      throw new Error('it was made with another STORE_KEY');
    }
  }

  /** The same for a store and its copies. */
  get id(): number {
    return this.#db.prepare('PRAGMA application_id').get()!.application_id as number;
  }

  close(): void {
    this.#db.close();
  }

  /** Save how players did in this Discord server, or outside of one. */
  save(guild: string | null, answers: readonly Answer[], at = Date.now()): void {
    const columns = 'player quiz number players kind guild deck question asked at outcome tries hints time'.split(' ');
    const add = this.#db.prepare(`INSERT INTO answers (${columns}) VALUES (${columns.map((name) => `:${name}`)})`);
    // Not if the player has deleted it in the meantime.
    const grant = this.#db.prepare(
      'UPDATE answers SET outcome = :outcome, writing = :writing WHERE player = :player AND quiz = :quiz AND number = :number',
    );
    this.#atOnce(() => {
      for (const { player: id, question, boxes, ...rest } of answers) {
        const saves = this.saves(id);
        if (saves === NOTHING) continue;
        const { quiz, number, outcome } = rest;
        const player = this.#seal(id);
        if (outcome === 'appealed') {
          const { answers, mistake } = question;
          const writing = boxes && saves === WRITING ? this.#seal(JSON.stringify({ answers, mistake, boxes })) : null;
          grant.run({ player, quiz, number, outcome, writing });
          continue;
        }
        const asked = `${question.before}【${question.reading}】${question.after} → ${question.answers[0]}`;
        add.run({ ...rest, player, guild: guild && this.#seal(guild), question: question.id ?? asked, asked, at });
      }
    });
  }

  /** Everything that was saved about a player's answers, oldest first. */
  answersOf(player: string): Record<string, unknown>[] {
    const rows = this.#db.prepare('SELECT * FROM answers WHERE player = ? ORDER BY at').all(this.#seal(player));
    return rows.map(({ player, guild, writing, ...rest }) => ({
      ...rest,
      at: new Date(rest.at as number).toISOString(),
      guild: guild && String(this.#open(guild as Uint8Array)),
      ...(writing ? { writing: this.#read(writing) } : {}),
    }));
  }

  /** All the writing that was wrongly refused, without whose it is. */
  get refused(): Refused[] {
    const rows = this.#db.prepare('SELECT writing FROM answers WHERE writing IS NOT NULL').all();
    return rows.map(({ writing }) => this.#read(writing));
  }

  about(player: string): About {
    const counted = this.#db
      .prepare('SELECT count(*) AS answers, min(at) AS since, count(writing) AS writing FROM answers WHERE player = ?')
      .get(this.#seal(player)) as unknown as Omit<About, 'saves'>;
    return { ...counted, saves: this.saves(player) };
  }

  saves(player: string): Saves {
    const row = this.#db.prepare('SELECT saves FROM choices WHERE player = ?').get(this.#seal(player));
    return (row as { saves: Saves } | undefined)?.saves ?? this.#usually;
  }

  /** From now on. Answers that were saved before stay, but writing only as long as the player agrees to it. */
  choose(player: string, saves: Saves): void {
    const id = this.#seal(player);
    this.#atOnce(() => {
      // Without any other choice, there is no need to remember the player.
      if (saves === this.#usually) this.#db.prepare('DELETE FROM choices WHERE player = ?').run(id);
      else this.#db.prepare('INSERT OR REPLACE INTO choices (player, saves) VALUES (?, ?)').run(id, saves);
      if (saves !== WRITING) this.#db.prepare('UPDATE answers SET writing = NULL WHERE player = ?').run(id);
    });
    this.#erase();
  }

  /** Delete everything about a player, except that nothing is to be saved, if that is what they chose. */
  forget(player: string): void {
    const id = this.#seal(player);
    this.#atOnce(() => {
      this.#db.prepare('DELETE FROM answers WHERE player = ?').run(id);
      this.#db.prepare('DELETE FROM choices WHERE player = ? AND saves > ?').run(id, NOTHING);
    });
    this.#erase();
  }

  /** What was last chosen in each channel. */
  get channels(): Map<string, Settings> {
    const rows = this.#db.prepare('SELECT channel, deck, points, seconds FROM channels').all();
    return new Map(rows.map(({ channel, ...settings }) => [String(this.#open(channel as Uint8Array)), { ...settings } as unknown as Settings]));
  }

  saveChannel(channel: string, { deck, points, seconds }: Settings, at = Date.now()): void {
    this.#db
      .prepare('INSERT OR REPLACE INTO channels (channel, deck, points, seconds, at) VALUES (?, ?, ?, ?, ?)')
      .run(this.#seal(channel), deck, points, seconds, at);
  }

  /** Delete what is older than KEPT. */
  tidy(now = Date.now()): void {
    const gone = 'player IN (SELECT player FROM answers GROUP BY player HAVING max(at) < ?)';
    this.#atOnce(() => {
      this.#db.prepare(`DELETE FROM choices WHERE saves > ${NOTHING} AND ${gone}`).run(now - KEPT);
      this.#db.prepare(`DELETE FROM answers WHERE ${gone}`).run(now - KEPT);
      this.#db.prepare('DELETE FROM channels WHERE at < ?').run(now - KEPT);
    });
    this.#erase();
  }

  /** Write a copy to a file that doesn't exist yet. */
  copyTo(path: string): void {
    this.#db.prepare('VACUUM INTO ?').run(path);
  }

  /** How many answers there are. Throws if the file is damaged. */
  check(): number {
    const problems = this.#db.prepare('PRAGMA integrity_check').all().map(({ integrity_check }) => integrity_check);
    if (String(problems) !== 'ok') throw new Error(`it is damaged: ${problems[0]}`);
    return this.#db.prepare('SELECT count(*) AS count FROM answers').get()!.count as number;
  }

  #read(writing: unknown): Refused {
    return JSON.parse(String(this.#open(writing as Uint8Array))) as Refused;
  }

  /** SQLite leaves deleted rows in the file until something else needs the space. This writes the file anew. */
  #erase(): void {
    this.#db.exec('VACUUM');
  }

  /** Either all of it happens, or nothing. */
  #atOnce(change: () => void): void {
    this.#db.exec('BEGIN');
    try {
      change();
      this.#db.exec('COMMIT');
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
      throw error;
    }
  }
}
