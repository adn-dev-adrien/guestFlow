// specs/plugins/plugin-removal-resilience.md rule 29 — a cell run from a clone (`.git` is a directory) gets a sandbox git can read.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const tool = () => import(path.join(ROOT, 'scripts', 'plugin-removal.mjs'));
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();

test('rule 29: copyTree from a source whose .git is a directory leaves a sandbox where git rev-parse HEAD works', async () => {
  const { copyTree } = await tool();
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'removal-git-'));
  try {
    const from = path.join(base, 'src');
    const to = path.join(base, 'sandbox');
    ['', 'server', 'client'].forEach((d) => fs.mkdirSync(path.join(from, d, 'node_modules'), { recursive: true }));
    git(from, 'init', '-q');
    fs.writeFileSync(path.join(from, 'a.txt'), 'a');
    git(from, 'add', 'a.txt');
    git(from, 'commit', '-q', '-m', 'one');
    copyTree(from, to);
    assert.equal(git(to, 'rev-parse', 'HEAD'), git(from, 'rev-parse', 'HEAD'));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('rule 36: copyTree leaves the code graph, the audit work folder and the Playwright reports out of the sandbox, and keeps the sources', async () => {
  const { copyTree } = await tool();
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'removal-skip-'));
  try {
    const from = path.join(base, 'src');
    const to = path.join(base, 'sandbox');
    ['', 'server', 'client'].forEach((d) => fs.mkdirSync(path.join(from, d, 'node_modules'), { recursive: true }));
    ['graphify-out', '.test-audit-work', 'playwright-report', 'playwright-report-removal', 'test-results'].forEach((d) => {
      fs.mkdirSync(path.join(from, d), { recursive: true });
      fs.writeFileSync(path.join(from, d, 'heavy.bin'), 'x');
    });
    fs.mkdirSync(path.join(from, 'server', 'src'), { recursive: true });
    fs.writeFileSync(path.join(from, 'server', 'src', 'index.js'), 'x');
    copyTree(from, to);
    const left = fs.readdirSync(to);
    ['graphify-out', '.test-audit-work', 'playwright-report', 'playwright-report-removal', 'test-results'].forEach((d) => assert.ok(!left.includes(d), d));
    assert.ok(fs.existsSync(path.join(to, 'server', 'src', 'index.js')));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
