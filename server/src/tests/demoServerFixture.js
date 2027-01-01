// What the demo suites share: the real seed and the real server, each in its own process and its own folder.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const SERVER_DIR = path.join(__dirname, '..', '..');
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'demo-'));

// A child process as an operator's shell would start it: none of the test runner's own paths.
function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const key of ['NODE_TEST_CONTEXT', 'DB_PATH', 'GUESTFLOW_LOCAL_ENV', 'GUESTFLOW_UPLOADS_DIR', 'GUESTFLOW_DEMO']) {
    if (!(key in extra)) delete env[key];
  }
  return env;
}

const runSeed = (args, env) => spawnSync(process.execPath, [path.join(SERVER_DIR, 'scripts', 'seed-demo.js'), ...args], {
  cwd: SERVER_DIR, env: cleanEnv(env), encoding: 'utf8', timeout: 120000,
});

// Starts src/index.js; resolves once it answers, or with `exited` when it stops during the boot.
async function startServer(env) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [path.join(SERVER_DIR, 'src', 'index.js')], {
    cwd: SERVER_DIR, env: cleanEnv({ PORT: String(port), GUESTFLOW_LISTEN_HOST: '127.0.0.1', ...env }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const stop = () => new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', resolve);
    child.kill('SIGTERM');
  });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) return { exited: child.exitCode, log: () => log, stop };
    try {
      await fetch(`${base}/api/version`);
      return { base, log: () => log, stop };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  await stop();
  throw new Error(`server did not start:\n${log}`);
}

module.exports = { tempDir, runSeed, startServer };
