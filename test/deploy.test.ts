// Runs the scripts that put the quiz on a server, in a temporary folder that plays both the
// PC and the server. ssh, npm, curl and systemctl are stand-ins, so nothing leaves it.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';

const STAND_INS = {
  ssh: `while [[ $1 != suzuri ]]; do shift; done
    shift; exec bash -c "$*"`,
  doas: 'exec "$@"',
  npm: 'if [[ $1 == ci ]]; then mkdir node_modules; fi',
  npx: 'mkdir "${!#}"; echo page > "\${!#}/index.html"',
  // The file "running" holds the version that answers, and "quiz" for how many naps the quiz goes on.
  systemctl: `case $1 in
      restart) cat "$SERVER/current/version" > "$SERVER/running"; rm -f "$SERVER/quiz" ;;
      stop) rm "$SERVER/running" ;;
      show) cat "$SERVER/pid" ;;
    esac`,
  'apt-get': '',
  journalctl: 'echo "the log of $(cat "$SERVER/running")"',
  sleep: `left=$(cat "$SERVER/quiz" 2>/dev/null) || exit 0
    if ((left > 1)); then echo $((left - 1)) > "$SERVER/quiz"; else rm "$SERVER/quiz"; fi`,
  curl: `[[ -e $SERVER/running ]] || exit 7
    version=$(cat "$SERVER/running"); bot=true
    if [[ -e $SERVER/broken-$version ]]; then
      bot=false; [[ $* != *--fail* ]] || exit 22
    fi
    echo "{\\"version\\":\\"$version\\",\\"games\\":$([[ -e $SERVER/quiz ]] && echo 1 || echo 0),\\"bot\\":$bot}"`,
};

function setUp(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'suzuri-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const [bin, pc, server] = ['bin', 'pc', 'server'].map((name) => join(folder, name)) as [string, string, string];
  const write = (path: string, text: string, mode?: number) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, { mode });
  };
  for (const [name, script] of Object.entries(STAND_INS)) {
    write(join(bin, name), `#!/bin/bash\necho "${name} $*" >> "$SERVER/log"\n${script}\n`, 0o755);
  }
  for (const name of ['scripts/deploy.sh', 'scripts/set-credentials.ts', 'infra/switch.sh', 'infra/daily.sh']) {
    const script = readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
    write(join(pc, name), script.replaceAll(/\/srv\/suzuri|\/etc\/suzuri|\/var\/run/g, server), 0o755);
  }
  write(join(pc, '.gitignore'), readFileSync(new URL('../.gitignore', import.meta.url), 'utf8'));
  write(join(pc, '.env'), 'DISCORD_TOKEN=secret');
  write(join(pc, 'dist/index.html'), 'the page of the PC');
  write(join(pc, 'data/kanji.json'), '{}');
  write(join(pc, 'data/model/model.onnx'), 'network');
  write(join(pc, 'data/decks/試し.json'), 'questions', 0o600);
  mkdirSync(join(server, 'releases'), { recursive: true });

  const run = (command: string, ...args: string[]) => {
    const env = { PATH: `${bin}:${process.env.PATH}`, SERVER: server, GIT_CONFIG_GLOBAL: '/dev/null' };
    const { status, stdout, stderr } = spawnSync(command, args, { cwd: pc, env, encoding: 'utf8' });
    return { status, output: stdout + stderr };
  };
  run('git', 'init', '-q');
  run('git', 'add', '.');
  run('git', '-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'test');
  const commit = run('git', 'rev-parse', '--short', 'HEAD').output.trim();
  /** What the stand-ins were called with since the last time. */
  const calls = () => {
    const path = join(server, 'log');
    const log = existsSync(path) ? readFileSync(path, 'utf8') : '';
    rmSync(path, { force: true });
    return log.trim().split('\n');
  };
  const current = () => (existsSync(join(server, 'current')) ? readlinkSync(join(server, 'current')) : null);
  return { pc, server, commit, run, calls, current };
}

test('deploys, and goes back when a release does not work', { timeout: 30_000 }, (t) => {
  const { pc, server, commit, run, calls, current } = setUp(t);
  assert.equal(run('scripts/deploy.sh').status, 0);
  assert.equal(current(), `releases/${commit}`);
  assert.deepEqual(
    calls().filter((call) => /^(npm|systemctl)/.test(call)),
    ['npm test', 'npm run typecheck', 'npm ci --omit=dev --ignore-scripts', 'systemctl restart suzuri'],
  );
  const release = join(server, 'current');
  assert.deepEqual(readdirSync(release).sort(), ['.gitignore', 'data', 'dist', 'infra', 'node_modules', 'scripts', 'version']);
  assert.equal(readFileSync(join(release, 'version'), 'utf8'), `${commit}\n`);
  assert.equal(readFileSync(join(release, 'dist/index.html'), 'utf8'), 'page\n');
  assert.equal(readFileSync(join(release, 'data/model/model.onnx'), 'utf8'), 'network');
  assert.equal(readFileSync(join(pc, 'dist/index.html'), 'utf8'), 'the page of the PC');
  // The user of the quiz owns none of it.
  assert.equal(statSync(release).mode & 0o005, 0o005);
  assert.equal(statSync(join(release, 'data/decks/試し.json')).mode & 0o004, 0o004);

  // Other questions, but the same commit. A quiz is running, so it waits.
  writeFileSync(join(pc, 'data/decks/試し.json'), 'other questions');
  writeFileSync(join(server, 'quiz'), '3');
  assert.equal(run('scripts/deploy.sh').status, 0);
  assert.equal(current(), `releases/${commit}-2`);
  assert.equal(readFileSync(join(release, 'data/decks/試し.json'), 'utf8'), 'other questions');
  assert.equal(calls().filter((call) => call === 'sleep 5').length, 3);

  writeFileSync(join(server, `broken-${commit}-3`), '');
  const failed = run('scripts/deploy.sh');
  assert.equal(failed.status, 1);
  assert.match(failed.output, new RegExp(`the log of ${commit}-3\n\nRelease ${commit}-3 did not work.*Release ${commit}-2 is running again`));
  assert.equal(current(), `releases/${commit}-2`);
  assert.equal(calls().filter((call) => call === 'systemctl restart suzuri').length, 2);

  // The quiz never ends.
  writeFileSync(join(server, 'quiz'), '1000');
  assert.equal(run('scripts/deploy.sh').status, 1);
  assert.equal(current(), `releases/${commit}-2`);
  assert.ok(!calls().includes('systemctl restart suzuri'));
  assert.equal(run('scripts/deploy.sh', '--now').status, 0);
  assert.equal(current(), `releases/${commit}-5`);
  assert.ok(!calls().includes('sleep 5'));

  // Six are there now. The two that never worked count as the oldest, so one of them goes.
  assert.equal(run('scripts/deploy.sh').status, 0);
  const list = run(join(server, 'current/infra/switch.sh'));
  assert.equal(list.status, 1);
  assert.match(list.output, new RegExp(`newest first:\n${commit}-6\n${commit}-5\n${commit}-2\n${commit}\n${commit}-3\n$`));

  // By hand, back to the first.
  assert.equal(run(join(server, 'current/infra/switch.sh'), commit).status, 0);
  assert.equal(current(), `releases/${commit}`);
});

test('starts nothing for a cancelled deploy, and only one release at a time', { timeout: 20_000 }, (t) => {
  const { pc, server, commit, run, current } = setUp(t);
  for (let i = 0; i < 2; i++) assert.equal(run('scripts/deploy.sh').status, 0);
  const script = join(server, 'current/infra/switch.sh');

  // The other end is gone after the first line, and the quiz ends a while later.
  writeFileSync(join(server, 'quiz'), '100');
  run('bash', '-c', `${script} ${commit} | head -n 1`);
  assert.equal(current(), `releases/${commit}-2`);

  // While one waits, another one doesn't want to.
  writeFileSync(join(server, 'quiz'), '1');
  const other = `${script} ${commit}-2 --now &> "$SERVER/other"; rm -f "$SERVER/quiz"`;
  writeFileSync(join(pc, '../bin/sleep'), `#!/bin/bash\n${other}\n`);
  assert.equal(run(script, commit).status, 0);
  assert.match(readFileSync(join(server, 'other'), 'utf8'), /^Another deploy is still running/);
  assert.equal(current(), `releases/${commit}`);
});

test('stops the quiz when the very first release does not work', { timeout: 10_000 }, (t) => {
  const { server, commit, run, calls, current } = setUp(t);
  writeFileSync(join(server, `broken-${commit}`), '');
  const { status, output } = run('scripts/deploy.sh');
  assert.equal(status, 1);
  assert.match(output, /did not work, see above\. There is no older one/);
  assert.equal(current(), null);
  assert.equal(calls().at(-1), 'systemctl stop suzuri');
});

test('deploys nothing with uncommitted changes, or when a step fails', { timeout: 10_000 }, (t) => {
  const { pc, server, run, calls, current } = setUp(t);
  writeFileSync(join(pc, 'server.ts'), 'new file');
  const { status, output } = run('scripts/deploy.sh');
  assert.equal(status, 1);
  assert.match(output, /uncommitted changes/);
  assert.deepEqual(calls(), ['']);

  rmSync(join(pc, 'server.ts'));
  for (const step of ['test', 'run', 'ci']) {
    writeFileSync(join(pc, '../bin/npm'), `#!/bin/bash\n[[ $1 != ${step} ]]\n`);
    const { status, output } = run('scripts/deploy.sh');
    assert.equal(status, 1);
    assert.equal(output.includes('Sending release'), step === 'ci');
    assert.equal(current(), null);
    assert.deepEqual(readdirSync(join(server, 'releases')), []);
  }
});

test('sends only the credentials, and never shows them', (t) => {
  const { pc, server, run, calls } = setUp(t);
  const file = join(pc, '.env.dev');
  const key = 'ab'.repeat(32);
  const secrets = `VITE_DISCORD_CLIENT_ID=12\nDISCORD_CLIENT_SECRET="s3cr-et" # Bot page\nDISCORD_TOKEN=t0k.en_\nSTORE_KEY=${key}`;
  writeFileSync(file, `${secrets}\nOTHER=0ther\n`);
  const send = () => run(process.execPath, 'scripts/set-credentials.ts', '.env.dev');
  const sent = send();
  assert.equal(sent.status, 0, sent.output);
  const saved = readFileSync(join(server, 'env'), 'utf8');
  assert.equal(saved, `VITE_DISCORD_CLIENT_ID=12\nDISCORD_CLIENT_SECRET=s3cr-et\nDISCORD_TOKEN=t0k.en_\nSTORE_KEY=${key}\n# complete\n`);
  assert.equal(statSync(join(server, 'env')).mode & 0o777, 0o600);
  const log = calls();
  assert.equal(log.at(-1), 'systemctl try-restart suzuri');
  assert.doesNotMatch(sent.output + log.join(), /s3cr|t0k|abab|0ther/);

  for (const wrong of ['DISCORD_TOKEN=', "DISCORD_TOKEN='t0k $en'"]) {
    writeFileSync(file, `${secrets}\n${wrong}\n`);
    const { status, output } = send();
    assert.equal(status, 1);
    assert.match(output, /DISCORD_TOKEN/);
    assert.doesNotMatch(output, /s3cr|t0k/);
  }
  // Another key could not read what is saved there.
  for (const [other, problem] of [
    ['cd'.repeat(32), /The server has another STORE_KEY/],
    [key.slice(1), /STORE_KEY in \.env\.dev must have 64 hexadecimal digits/],
  ] as const) {
    writeFileSync(file, `${secrets}\nSTORE_KEY=${other}\n`);
    const { status, output } = send();
    assert.equal(status, 1);
    assert.match(output, problem);
    assert.doesNotMatch(output, /cdcd|abab/);
    assert.equal(readFileSync(join(server, 'env'), 'utf8'), saved);
  }
  writeFileSync(file, secrets.replace('t0k', 't1k'));
  assert.equal(send().status, 0);
  assert.match(readFileSync(join(server, 'env'), 'utf8'), /^DISCORD_TOKEN=t1k\.en_\nSTORE_KEY=(ab){32}$/m);
  writeFileSync(file, secrets);
  assert.equal(send().status, 0);
  calls();
  // The connection ends too early.
  for (const bytes of [0, 40]) {
    writeFileSync(join(pc, '../bin/ssh'), `#!/bin/bash\nshift; head -c ${bytes} | bash -c "$*"\nexit 255\n`);
    const { status, output } = send();
    assert.equal(status, 1);
    assert.doesNotMatch(output, /s3cr|t0k/);
    assert.equal(readFileSync(join(server, 'env'), 'utf8'), saved);
    assert.ok(!calls().includes('systemctl try-restart suzuri'));
  }
});

test('updates Caddy and restarts for updates in the morning, but not during a quiz', async (t) => {
  const { pc, server, run, calls } = setUp(t);
  const daily = () => {
    assert.equal(run('infra/daily.sh').status, 0);
    return calls().filter((call) => /^(systemctl re|apt-get)/.test(call));
  };
  // A program that an update replaces while it runs.
  const program = join(server, 'node');
  const copy = () => writeFileSync(`${program}.new`, readFileSync('/bin/sleep'), { mode: 0o755 });
  copy();
  renameSync(`${program}.new`, program);
  const child = spawn(program, ['60'], { argv0: 'sleep' });
  t.after(() => child.kill());
  writeFileSync(join(server, 'pid'), String(child.pid));
  mkdirSync(join(server, 'current'));
  writeFileSync(join(server, 'current/version'), 'a');

  writeFileSync(join(server, 'reboot-required'), '');
  assert.deepEqual(daily(), [], 'no answer');
  writeFileSync(join(server, 'running'), 'a');
  writeFileSync(join(server, 'quiz'), '1');
  assert.deepEqual(daily(), [], 'a quiz');
  rmSync(join(server, 'quiz'));
  const caddy = 'apt-get install -y --only-upgrade caddy';
  assert.deepEqual(daily(), [caddy, 'systemctl reboot']);
  rmSync(join(server, 'reboot-required'));
  assert.deepEqual(daily(), [caddy]);
  copy();
  renameSync(`${program}.new`, program);
  // Without the update of Caddy, the rest still happens.
  writeFileSync(join(pc, '../bin/apt-get'), '#!/bin/bash\nexit 100\n');
  assert.deepEqual(daily(), ['systemctl restart suzuri']);
});

test('has no syntax errors in the scripts for the server', () => {
  for (const name of ['infra/setup.sh', 'infra/switch.sh', 'infra/daily.sh', 'scripts/deploy.sh']) {
    const { status, stderr } = spawnSync('bash', ['-n', name], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
    assert.equal(status, 0, stderr);
  }
});
