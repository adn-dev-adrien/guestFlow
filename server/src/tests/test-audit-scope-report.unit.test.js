/**
 * specs/tech/test-redundancy-audit.md rules 1, 8 and 9 — what the audit measures, what its report may load,
 * and that it stays out of `verify` and of every CI workflow.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
const AUDIT = path.join(ROOT, 'scripts', 'test-audit');

test('specs/tech/test-redundancy-audit.md rule 1: the audit measures the server, client, guest app, Studio and control-plane suites, never E2E', async () => {
  const { PACKAGES } = await import(path.join(AUDIT, 'coverage.mjs'));
  const suites = [...new Set(Object.values(PACKAGES).map((p) => p.suite))].sort();
  assert.deepEqual(suites, ['client', 'control-plane', 'guest', 'server', 'studio']);
  for (const p of Object.values(PACKAGES)) assert.doesNotMatch(p.dir, /(^|\/)e2e(\/|$)/);
});

const data = () => ({
  sample: 0,
  minBodyNodes: 25,
  suites: {
    server: { packages: ['server'], tests: 10, files: 4, ms: 4000, redundantTests: 3, redundantFiles: 1, redundantMs: 900, unmeasured: 0, duplicateGroups: { exact: 1 } },
  },
  families: [{ family: 'pricing', suite: 'server', tests: 10, redundantTests: 3, files: 4, redundantFiles: 1 }],
  classification: { delete: 0, merge: 0, keep: 0, todo: 1 },
  duplicateTotal: 1,
  gain: { tests: 3, files: 1, verifyMs: 60000, verifyBaseMin: 28 },
  items: [{
    type: 'file', suite: 'server', package: 'server', family: 'pricing', name: 'src/tests/a.unit.test.js', tests: 3, ms: 900,
    elements: 12, rules: [], coveredBy: ['src/tests/b.unit.test.js'], verdict: null, note: '</script><img src=x>',
    reason: 'Aucune ligne ni branche qui ne soit couverte par un autre fichier.',
  }],
});

test('specs/tech/test-redundancy-audit.md rule 8: the report is self-contained, in French, one chart per finding, the candidates listed', async () => {
  const { buildReport } = await import(path.join(AUDIT, 'report.mjs'));
  const html = buildReport(data());
  assert.doesNotMatch(html, /\b(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i, 'no resource fetched from elsewhere');
  assert.doesNotMatch(html, /@import|url\(\s*["']?(?:https?:)?\/\//i);
  assert.match(html, /<html[^>]*lang="fr"/);
  assert.ok((html.match(/<svg\b/g) || []).length >= 3, 'tests, files and time charts at least');
  assert.match(html, /src\/tests\/a\.unit\.test\.js/);
  assert.doesNotMatch(html, /<\/script><img src=x>/, 'a note never closes the embedded data');
});

test('specs/tech/test-redundancy-audit.md rule 9: run.mjs takes --suite, and neither verify nor any workflow runs the audit', () => {
  const run = fs.readFileSync(path.join(AUDIT, 'run.mjs'), 'utf8');
  assert.match(run, /--suite/);
  const verify = fs.readFileSync(path.join(ROOT, 'scripts', 'verify.mjs'), 'utf8');
  assert.doesNotMatch(verify, /test-audit/);
  const wf = path.join(ROOT, '.github', 'workflows');
  for (const f of fs.readdirSync(wf)) assert.doesNotMatch(fs.readFileSync(path.join(wf, f), 'utf8'), /test-audit/, f);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const [name, cmd] of Object.entries(pkg.scripts || {})) {
    if (/^(verify|prepush|test)/.test(name)) assert.doesNotMatch(cmd, /test-audit/, name);
  }
});

test('specs/tech/test-redundancy-audit.md rule 2: the coverage converter is loaded from the audit\'s provider prefix, never from a package\'s own node_modules', () => {
  const tools = fs.readFileSync(path.join(AUDIT, 'tools.mjs'), 'utf8');
  const loader = tools.slice(tools.indexOf('export async function loadConverter'), tools.indexOf('\n}\n', tools.indexOf('export async function loadConverter')));
  assert.match(loader, /providerPrefix\(/);
  assert.doesNotMatch(loader, /'client', 'node_modules'|client\/node_modules/);
});

test('specs/tech/test-redundancy-audit.md rule 10: « sample » comes from what the cache holds, and a cache from another tree is refused', () => {
  const run = fs.readFileSync(path.join(AUDIT, 'run.mjs'), 'utf8');
  assert.match(run, /cacheState\(pkg\)/);
  assert.match(run, /sample: sampleSize/);
  assert.doesNotMatch(run, /sample: sampled \? sample : 0/);
  const coverage = fs.readFileSync(path.join(AUDIT, 'coverage.mjs'), 'utf8');
  assert.match(coverage, /sampled: !\(state\.of > 0\) \|\| state\.files < state\.of, stale: state\.key !== treeKey\(\)/);
});

test('specs/tech/test-redundancy-audit.md rule 2: the provider prefix\'s package.json is private and UNLICENSED, like every package.json the licence check walks', () => {
  const tools = fs.readFileSync(path.join(AUDIT, 'tools.mjs'), 'utf8');
  assert.match(tools, /'\{"private":true,"license":"UNLICENSED"\}\\n'/);
});
