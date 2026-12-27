// specs/plugins/plugin-removal-resilience.md rules 36, 37 — the removal matrix runs on the Mac before every release, and on no GitHub workflow.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const tool = () => import(path.join(ROOT, 'scripts', 'plugin-removal.mjs'));
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');

test('rule 36: no workflow runs the matrix any more, and no cell runs in place', () => {
  assert.ok(!fs.existsSync(path.join(ROOT, '.github', 'workflows', 'plugin-removal.yml')));
  fs.readdirSync(path.join(ROOT, '.github', 'workflows')).forEach((name) => {
    assert.doesNotMatch(read('.github', 'workflows', name).split('\n').filter((l) => !/^\s*#/.test(l)).join('\n'), /plugin-removal\.mjs/, name);
  });
  const script = read('scripts', 'plugin-removal.mjs');
  assert.doesNotMatch(script, /--in-place|inPlace/);
  assert.doesNotMatch(script, /process\.env\.CI !== 'true'/);
});

test('rule 36: `npm run removal:all` runs `all`', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['removal:all'], 'node scripts/plugin-removal.mjs all');
});

test('rule 36: `all` plans the bare pass, the two sweep shards and one cell per plugin, each job on its own ports', async () => {
  const { planJobs, listPlugins } = await tool();
  const jobs = planJobs(ROOT);
  const ids = listPlugins(ROOT);
  assert.deepEqual(jobs.map((j) => j.name), ['bare', 'sweep 1/2', 'sweep 2/2', ...ids.map((id) => `cell ${id}`)]);
  assert.deepEqual(jobs[0].args, ['bare']);
  assert.deepEqual(jobs[1].args.slice(0, 3), ['sweep', '--shard', '1/2']);
  assert.deepEqual(jobs[2].args.slice(0, 3), ['sweep', '--shard', '2/2']);
  const ports = jobs.flatMap((j) => {
    if (j.args[0] === 'cell') return [Number(j.args[j.args.indexOf('--port') + 1]), Number(j.args[j.args.indexOf('--snapshot-port') + 1])];
    if (j.args[0] === 'sweep') return [Number(j.args[j.args.indexOf('--port') + 1])];
    return [];
  });
  assert.equal(new Set(ports).size, ports.length, 'no two jobs, no cell and its snapshot server, share a port');
  assert.ok(ports.length > 2 * ids.length);
  jobs.filter((j) => j.args[0] === 'cell').forEach((j) => {
    assert.equal(Number(j.args[j.args.indexOf('--snapshot-port') + 1]), Number(j.args[j.args.indexOf('--port') + 1]) + 2);
  });
});

test('rule 36: `all` runs jobs three at a time by default, from copies under TMPDIR, refuses a Node that is not the .nvmrc one, and exits 1 on any red', () => {
  const script = read('scripts', 'plugin-removal.mjs');
  assert.match(script, /flag\('--jobs', '3'\)/);
  assert.match(script, /nodeMatches\(process\.version, nvmrc\)/);
  assert.match(script, /gf-removal-all-/);
  assert.match(script, /--sandbox/);
  assert.match(script, /red\.length \? 1 : 0/);
  assert.match(script, /logs: \$\{folder\}/);
  assert.match(script, /claimPorts\(planned, taken\)/, 'a port block that answers is skipped, not shared');
});

test('rule 36: the failing titles of a step log are the node `✖` lines and the numbered Playwright failures', async () => {
  const { failingTitles } = await tool();
  const log = ['✔ fine (1ms)', '✖ rule 3: reads a plugin it does not name (12.5ms)', '  1) [chromium] › removal.spec.js:10:5 › the page loads', '✖ failing tests:', '✖ rule 3: reads a plugin it does not name (2ms)'].join('\n');
  assert.deepEqual(failingTitles(log), ['rule 3: reads a plugin it does not name', '[chromium] › removal.spec.js:10:5 › the page loads']);
  assert.equal(failingTitles(Array.from({ length: 9 }, (_, i) => `✖ t${i}`).join('\n')).length, 3);
});

test('rule 37: the release skill\'s pre-flight runs `removal:all` before any bump, stops on a red and loops through the ordinary cycle until green', () => {
  const skill = read('.claude', 'skills', 'guestflow-release', 'SKILL.md');
  // specs/hosting/self-update-and-releases.md rule 63: the pre-flight runs at step 5b, on the release branch cut at step 2
  const step2 = skill.slice(skill.indexOf('## Step 5 — Release PR'), skill.indexOf('## Step 6'));
  assert.match(step2, /npm run removal:all/);
  assert.match(step2, /npm run release:preflight/);
  assert.match(step2, /Any red stops the release/);
  assert.match(step2, /fix branch,\s+`npm run verify`, a PR, green CI, squash-merge/);
  assert.match(step2, /again — repeat until one run is\s+entirely green/);
  assert.match(step2, /Never skip a red, never rerun « to see »/);
  assert.ok(skill.indexOf('npm run removal:all') > skill.indexOf('gh pr create'), 'after the release PR is open, on its tree');
  const report = skill.slice(skill.indexOf('## Step 9 — Report'), skill.indexOf('## Step 9b'));
  assert.match(report, /removal:all/);
});

test('rule 36: a job of `all` running past its cap is reported red and killed with every process it started, a detached one too', async () => {
  const { runJob, JOB_TIMEOUT_MS } = await import(require('path').join(__dirname, '..', '..', '..', 'scripts', 'plugin-removal.mjs'));
  assert.equal(JOB_TIMEOUT_MS, 45 * 60 * 1000);
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-cap-'));
  try {
    const pidFile = path.join(folder, 'pids');
    const script = path.join(folder, 'job.js');
    // A step (spawnSync, like the cell's) that starts a detached server, as Playwright does with its webServer, then hangs.
    fs.writeFileSync(script, `
      const { spawn, spawnSync } = require('child_process');
      const server = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' });
      const sandbox = process.argv[process.argv.indexOf('--sandbox') + 1];
      require('fs').mkdirSync(require('path').join(sandbox, 'test-results', 'trace'), { recursive: true });
      require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(server.pid));
      spawnSync('sleep', ['60']);
    `);
    const r = await runJob({ name: 'cell fx', args: [] }, { folder, script, timeoutMs: 5000 });
    assert.equal(r.ok, false);
    assert.match(r.failing[0], /killed after/);
    const server = Number(fs.readFileSync(pidFile, 'utf8'));
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    for (let i = 0; i < 50 && alive(server); i += 1) await new Promise((res) => setTimeout(res, 20));
    assert.equal(alive(server), false, 'the detached server the job started is gone');
    assert.equal(fs.existsSync(path.join(folder, 'sandbox-cell_fx')), false, 'the copy of the tree is removed, red or green');
    assert.equal(fs.existsSync(path.join(r.dir, 'test-results', 'trace')), true, 'a red job keeps its Playwright traces next to its logs');
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('rule 36: the cap kills a job with the steps it started, none left running', async () => {
  const { killGroup } = await import(require('path').join(__dirname, '..', '..', '..', 'scripts', 'plugin-removal.mjs'));
  const { spawn } = require('child_process');
  const job = spawn(process.execPath, ['-e', "const c = require('child_process').spawn('sleep', ['30'], { stdio: 'ignore' }); console.log(c.pid); setInterval(() => {}, 1000);"], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const grandchild = await new Promise((resolve) => job.stdout.once('data', (d) => resolve(Number(String(d).trim()))));
  const closed = new Promise((resolve) => job.once('close', resolve));
  killGroup(job);
  await closed;
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 50 && alive(grandchild); i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.equal(alive(grandchild), false, 'the step the job started is gone too');
});

test('rule 36: removal:all kills its running jobs when it is interrupted', () => {
  const source = require('fs').readFileSync(require('path').join(__dirname, '..', '..', '..', 'scripts', 'plugin-removal.mjs'), 'utf8');
  const all = source.slice(source.indexOf('async function all()'));
  assert.match(all, /SIGNAL_CODES = \{ SIGHUP: 129, SIGINT: 130, SIGTERM: 143 \}/);
  assert.match(all, /killGroup\(child\);\s+fs\.rmSync\(child\.sandbox/);
});

test('rule 36: removal:all refuses an uncommitted change in the code folders, and names it', async () => {
  const { uncommittedCode } = await import(require('path').join(__dirname, '..', '..', '..', 'scripts', 'plugin-removal.mjs'));
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { execFileSync } = require('child_process');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-dirty-'));
  try {
    const git = (...a) => execFileSync('git', a, { cwd: root, stdio: 'ignore' });
    git('init', '-q');
    fs.mkdirSync(path.join(root, 'server'));
    fs.writeFileSync(path.join(root, 'server', 'a.js'), '1');
    git('add', '.');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'x');
    assert.deepEqual(uncommittedCode(root), []);
    fs.writeFileSync(path.join(root, 'server', 'b.unit.test.js'), '2');
    fs.writeFileSync(path.join(root, 'notes.md'), 'outside the code folders');
    assert.deepEqual(uncommittedCode(root), ['?? server/b.unit.test.js']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
