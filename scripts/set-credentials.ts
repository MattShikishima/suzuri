// Puts the credentials from an .env file on the server. If the quiz runs there, it restarts.
// Usage: npm run set-credentials -- .env
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const NEEDED = ['VITE_DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_TOKEN'];
const OPTIONAL = ['SAVE_SAMPLES_OF'];

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const path = process.argv[2] ?? fail('Usage: npm run set-credentials -- .env');
const found = parseEnv(readFileSync(path, 'utf8'));
const missing = NEEDED.filter((name) => !found[name]);
if (missing.length) fail(`Missing from ${path}: ${missing.join(', ')}. See .env.example.`);
const lines = [...NEEDED, ...OPTIONAL].filter((name) => found[name]).map((name) => {
  // systemd reads quotes, spaces and backslashes in its own way.
  if (!/^[\w.-]+$/.test(found[name]!)) fail(`${name} in ${path} has unexpected characters.`);
  return `${name}=${found[name]}\n`;
});

// Through standard input, because everyone on a machine can see the arguments of its programs.
// If the connection ends too early, the last line is missing, and the old file stays.
const save = [
  'settings=$(cat)',
  'echo "$settings" | grep -qx "# complete"',
  'umask 077',
  'echo "$settings" > /etc/suzuri/env.new',
  'mv /etc/suzuri/env.new /etc/suzuri/env',
  'systemctl try-restart suzuri',
].join(' && ');
execFileSync('ssh', ['suzuri', `doas sh -c '${save}'`], {
  input: `${lines.join('')}# complete\n`,
  stdio: ['pipe', 'inherit', 'inherit'],
});
console.log(`Saved ${lines.length} settings from ${path} on the server.`);
