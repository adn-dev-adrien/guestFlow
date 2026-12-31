// specs/hosting/self-update-and-releases.md rule 29 — the helper saves PM2's list once a version is verified, so a reboot
// restarts the app with the environment of ecosystem.config.js.
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SCRIPT = path.join(__dirname, '../../scripts/apply-update.sh');

// `booted` is what each restart brings up, in order; the fake pm2 stamps it the way a real boot does.
async function runHelper(t, { booted, saveExit = 0 }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-update-save-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const version of ['1.0.0', '1.1.0']) fs.mkdirSync(path.join(root, 'releases', version), { recursive: true });
  const file = (name) => path.join(root, name);
  booted.forEach((version, i) => fs.writeFileSync(file(`boot-${i + 1}`), JSON.stringify({ version })));
  fs.writeFileSync(file('pm2'), `#!/usr/bin/env bash
echo "$1" >> "${file('calls')}"
[ "$1" = save ] && exit ${saveExit}
cp "${root}/boot-$(grep -c startOrRestart "${file('calls')}")" "${file('runtime.json')}"
`, { mode: 0o755 });
  const server = http.createServer((req, res) => res.end('ok'));
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  const code = await new Promise((resolve, reject) => {
    spawn('bash', [SCRIPT, '--root', root, '--target', '1.1.0', '--from', '1.0.0',
      '--previous-dir', path.join(root, 'releases', '1.0.0'), '--pm2', file('pm2'), '--ecosystem', file('ecosystem.config.js'),
      '--status', file('status.json'), '--runtime', file('runtime.json'), '--log', file('update.log'),
      '--health', `http://127.0.0.1:${server.address().port}/`, '--started-at', new Date().toISOString(), '--timeout', '2',
    ], { stdio: 'ignore' }).on('error', reject).on('close', resolve);
  });
  return {
    code,
    calls: fs.readFileSync(file('calls'), 'utf8').trim().split('\n'),
    phase: JSON.parse(fs.readFileSync(file('status.json'), 'utf8')).phase,
    log: fs.readFileSync(file('update.log'), 'utf8'),
  };
}

// The helper sleeps for real: the cases run side by side.
describe('rule 29: pm2 save', { concurrency: true }, () => {
  test('a verified update saves the process list', async (t) => {
    const { code, calls, phase } = await runHelper(t, { booted: ['1.1.0'] });
    assert.deepEqual({ code, calls, phase }, { code: 0, calls: ['startOrRestart', 'save'], phase: 'done' });
  });

  test('a rollback saves only once the previous version serves again', async (t) => {
    const { code, calls, phase } = await runHelper(t, { booted: ['1.0.0', '1.0.0'] });
    assert.deepEqual({ code, calls, phase }, { code: 1, calls: ['startOrRestart', 'startOrRestart', 'save'], phase: 'rolled_back' });
  });

  test('a failed save is logged and leaves the update done', async (t) => {
    const { code, phase, log } = await runHelper(t, { booted: ['1.1.0'], saveExit: 1 });
    assert.deepEqual({ code, phase }, { code: 0, phase: 'done' });
    assert.match(log, /WARNING: pm2 save failed/);
  });
});
