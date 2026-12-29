// Copies the writing that the server has saved into data/samples, for the benchmark.
// Lines that are only on this PC stay.
// Usage: npm run get-samples
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';

const there = execFileSync('ssh', ['suzuri', 'doas cat /var/lib/suzuri/samples/refused.jsonl'], {
  encoding: 'utf8',
  maxBuffer: Infinity,
});
const folder = new URL('../data/samples/', import.meta.url);
const file = new URL('refused.jsonl', folder);
const here = new Set(existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []);
const missing = there.split('\n').filter((line) => line && !here.has(line));
mkdirSync(folder, { recursive: true });
appendFileSync(file, missing.map((line) => `${line}\n`).join(''));
console.log(`${missing.length} new in data/samples/refused.jsonl.`);
