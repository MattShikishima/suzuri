// Copies the newest backup from the server to data/backup.db, if it opens and is complete.
// Usage: npm run get-backup
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ANSWERS, Store } from '../server/store.ts';

const FOLDER = '/var/lib/suzuri/backups';
const DAY = 24 * 60 * 60_000;
const file = fileURLToPath(new URL('../data/backup.db', import.meta.url));
const unchecked = `${file}.new`;

function fail(message: string): never {
  rmSync(unchecked, { force: true });
  console.error(message);
  process.exit(1);
}

/** Run a command on the server. */
function there(command: string): Buffer {
  return execFileSync('ssh', ['suzuri', command], { maxBuffer: Infinity, stdio: ['ignore', 'pipe', 'inherit'] });
}

/** Look into a backup without changing it. */
function inspect(path: string): { id: number; answers: number } {
  const store = new Store(path, process.env.STORE_KEY ?? '', ANSWERS, true);
  try {
    return { id: store.id, answers: store.check() };
  } finally {
    store.close();
  }
}

const sum = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

const newest = String(there(`doas ls ${FOLDER}`)).split('\n').filter((name) => name.endsWith('.db')).sort().at(-1);
if (!newest) fail('There is no backup on the server yet.');
const day = newest.slice(0, -3);
if (existsSync(file) && String(there(`doas sha256sum ${FOLDER}/${newest}`)).startsWith(sum(file))) {
  if (Date.now() - Date.parse(day) > 2 * DAY) fail(`The server has made no backup since ${day}. Its log says why: journalctl -u suzuri`);
  // Says nothing, so that it can run every hour.
  process.exit();
}
writeFileSync(unchecked, there(`doas cat ${FOLDER}/${newest}`), { mode: 0o600 });

let found;
try {
  found = inspect(unchecked);
} catch (error) {
  fail(`The backup of ${day} on the server is no good: ${(error as Error).message}. data/backup.db stays as it was.`);
}
// A server that had to be set up again starts with nothing, and this may be the last good copy.
if (existsSync(file) && inspect(file).id !== found.id) {
  fail('The server has started a new file since data/backup.db was fetched, so that stays. Delete it if that is right.');
}
renameSync(unchecked, file);
console.log(`data/backup.db is now the backup of ${day}, with ${found.answers} answers.`);
