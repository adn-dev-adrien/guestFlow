// specs/tech/spec-rule-coverage.md rule 22 (loop Dec r2 suites-ci-b5) — `--changed` also fails on a spec the PR does not touch when the PR deletes or
// renames a file that spec links: the code a PR removes breaks the links of specs it never opens.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'check-spec-coverage.mjs');
const load = () => import(SCRIPT);
const spec = (extra) => `# S\n\n| **Status** | Draft |\n\n## 3. Functional rules\n\n1. **A rule.**\n\n${extra}\n\n## 4. Architecture\n`;

test('rule 22: a link to a file the PR removes is reported, a link to a file that is still there is not', async () => {
  const { linksToGoneFiles } = await load();
  const gone = new Set(['client/src/Old.jsx']);
  const text = '[a](../../client/src/Old.jsx) [b](../../client/src/Kept.jsx) [c](../x.md) [d](../../client/src/Old.jsx#L3)';
  assert.deepEqual(linksToGoneFiles(text, 'specs/dom/s.md', gone, () => false), ['../../client/src/Old.jsx', '../../client/src/Old.jsx#L3']);
  assert.deepEqual(linksToGoneFiles(text, 'specs/dom/s.md', gone, (rel) => rel === 'client/src/Old.jsx'), [], 'a file re-added at the same path is not gone');
  assert.deepEqual(linksToGoneFiles(text, 'specs/dom/s.md', new Set(), () => false), []);
});

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-gone-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.copyFileSync(SCRIPT, path.join(dir, 'scripts', 'check-spec-coverage.mjs'));
  fs.copyFileSync(path.join(path.dirname(SCRIPT), 'spec-rule-citations.mjs'), path.join(dir, 'scripts', 'spec-rule-citations.mjs'));
  fs.cpSync(path.join(path.dirname(SCRIPT), 'lib'), path.join(dir, 'scripts', 'lib'), { recursive: true });
  git('init', '-q', '-b', 'main');
  const gate = () => spawnSync(process.execPath, ['scripts/check-spec-coverage.mjs', '--changed', '--base', 'main'], { cwd: dir, encoding: 'utf8' });
  return { dir, git, write, gate };
}

test('rule 22: end to end — deleting or renaming a linked file reds the gate on an untouched spec; the untouched link to a kept file stays green', () => {
  const r = repo();
  r.write('client/src/Old.jsx', 'x');
  r.write('client/src/Kept.jsx', 'x');
  r.write('specs/dom/INDEX.md', '- `linker`\n');
  r.write('specs/dom/linker.md', spec('See [old](../../client/src/Old.jsx) and [kept](../../client/src/Kept.jsx).'));
  r.git('add', '-A'); r.git('commit', '-qm', 'base');
  r.git('checkout', '-qb', 'pr');
  r.git('rm', '-q', 'client/src/Old.jsx'); r.git('commit', '-qm', 'delete');
  const out = r.gate();
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stderr, /specs\/dom\/linker\.md : le lien relatif « \.\.\/\.\.\/client\/src\/Old\.jsx »/);
  assert.doesNotMatch(out.stderr, /Kept\.jsx/);
  r.git('checkout', '-q', 'main'); r.git('checkout', '-qb', 'pr2');
  r.git('mv', 'client/src/Kept.jsx', 'client/src/Moved.jsx'); r.git('commit', '-qm', 'rename');
  const renamed = r.gate();
  assert.equal(renamed.status, 1, renamed.stdout + renamed.stderr);
  assert.match(renamed.stderr, /Kept\.jsx/);
});

test('rule 22: a PR that removes no linked file is not judged on the specs it does not touch', () => {
  const r = repo();
  r.write('client/src/Old.jsx', 'x');
  r.write('specs/dom/INDEX.md', '- `linker`\n');
  r.write('specs/dom/linker.md', spec('See [old](../../client/src/Old.jsx).'));
  r.git('add', '-A'); r.git('commit', '-qm', 'base');
  r.git('checkout', '-qb', 'pr');
  r.write('client/src/Other.jsx', 'y');
  r.git('add', '-A'); r.git('commit', '-qm', 'add');
  const out = r.gate();
  assert.equal(out.status, 0, out.stdout + out.stderr);
});
