/**
 * specs/tech/test-redundancy-audit.md rules 3, 4, 5 and 7 — the redundancy logic of `scripts/test-audit/`, on recorded
 * coverage fixtures (no process is run): unique contribution, the greedy order, the rule condition, duplicate tests.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { listPlugins } = require('../plugins/sdk/testing');
// The comment strip and the test extraction parse with @babel/parser from client/node_modules; a server-only install
// (the weekly `server` job) has none, and those paths then fall back by design (raw source, no extraction).
const NO_PARSER = (() => { try { require.resolve('@babel/parser', { paths: [path.join(__dirname, '..', '..', '..', 'client')] }); return false; } catch { return 'needs @babel/parser from client/node_modules (not installed by a server-only job)'; } })();

const AUDIT = path.join(__dirname, '..', '..', '..', 'scripts', 'test-audit');
const load = () => import(path.join(AUDIT, 'redundancy.mjs'));

/** A recorded coverage record: `lines` of one production file, `arms` its branch arms. */
const rec = (file, { lines = [], arms = [], ms = 10, tests = 3, failed = 0, measured = true } = {}) => ({
  file, ms, tests, failed, measured, cov: lines.length || arms.length ? { 'src/prod.js': { l: lines, b: arms } } : {},
});
const cites = (map) => new Map(Object.entries(map).map(([f, rules]) => [f, new Set(rules)]));
const counts = (citations) => {
  const m = new Map();
  for (const rules of citations.values()) for (const r of rules) m.set(r, (m.get(r) || 0) + 1);
  return m;
};
const run = async (records, citationsByFile = {}) => {
  const { findRedundantFiles } = await load();
  const citations = cites(citationsByFile);
  return findRedundantFiles(records, { citations, ruleCounts: counts(citations) });
};
const names = (rows) => rows.map((r) => r.file).sort();

test('specs/tech/test-redundancy-audit.md rule 5: a file whose lines and arms are all covered by another file is redundant', async () => {
  const out = await run([
    rec('big.test.js', { lines: [1, 2, 3, 4], arms: ['0.0', '0.1'] }),
    rec('small.test.js', { lines: [2, 3], arms: ['0.0'], ms: 1 }),
  ]);
  assert.deepEqual(names(out.redundant), ['small.test.js']);
  assert.deepEqual(out.redundant[0].coveredBy, ['big.test.js']);
  assert.deepEqual(names(out.kept), ['big.test.js']);
});

test('specs/tech/test-redundancy-audit.md rule 4: a branch arm only one file takes keeps that file, even when its lines are covered elsewhere', async () => {
  const out = await run([
    rec('a.test.js', { lines: [1, 2], arms: ['0.0'] }),
    rec('b.test.js', { lines: [1, 2], arms: ['0.0', '0.1'] }),
  ]);
  assert.deepEqual(names(out.redundant), ['a.test.js']);
  assert.equal(out.uniqueInitial['b.test.js'], 1);
  assert.equal(out.uniqueInitial['a.test.js'], 0);
});

test('specs/tech/test-redundancy-audit.md rule 5: two files that cover each other leave one kept', async () => {
  const out = await run([
    rec('a.test.js', { lines: [1, 2, 3], ms: 5 }),
    rec('b.test.js', { lines: [1, 2, 3], ms: 9 }),
  ]);
  assert.equal(out.redundant.length, 1);
  assert.equal(out.kept.length, 1);
});

test('specs/tech/test-redundancy-audit.md rule 5: the most expensive file is decided first, so the cheap one is the one kept', async () => {
  const out = await run([
    rec('cheap.test.js', { lines: [1, 2, 3], ms: 2 }),
    rec('slow.test.js', { lines: [1, 2, 3], ms: 900 }),
  ]);
  assert.deepEqual(names(out.redundant), ['slow.test.js']);
  assert.deepEqual(names(out.kept), ['cheap.test.js']);
});

test('specs/tech/test-redundancy-audit.md rule 5: totals are recomputed after each removal, a chain of three keeps the last holder', async () => {
  const out = await run([
    rec('a.test.js', { lines: [1, 2], ms: 30 }),
    rec('b.test.js', { lines: [1, 2], ms: 20 }),
    rec('c.test.js', { lines: [1, 2], ms: 10 }),
  ]);
  assert.deepEqual(names(out.redundant), ['a.test.js', 'b.test.js']);
  assert.deepEqual(names(out.kept), ['c.test.js']);
});

test('specs/tech/test-redundancy-audit.md rule 5: a file citing a rule no other file cites is kept although it covers nothing unique', async () => {
  const out = await run(
    [rec('a.test.js', { lines: [1, 2] }), rec('b.test.js', { lines: [1, 2], ms: 1 })],
    { 'a.test.js': ['spec-x:4'], 'b.test.js': [] },
  );
  assert.deepEqual(names(out.redundant), ['b.test.js']);
  assert.deepEqual(out.kept.find((k) => k.file === 'a.test.js').soleRules, ['spec-x:4']);
});

test('specs/tech/test-redundancy-audit.md rule 5: a rule also cited by a kept file elsewhere in the repository does not protect the file', async () => {
  const out = await run(
    [rec('a.test.js', { lines: [1] }), rec('b.test.js', { lines: [1], ms: 1 })],
    { 'a.test.js': ['spec-x:4'], 'b.test.js': ['spec-x:4'] },
  );
  assert.equal(out.redundant.length, 1);
});

test('specs/tech/test-redundancy-audit.md rule 5: two files sharing the only citation of a rule are not both removed', async () => {
  const out = await run(
    [rec('a.test.js', { lines: [1] }), rec('b.test.js', { lines: [1], ms: 1 })],
    { 'a.test.js': ['spec-x:9'], 'b.test.js': ['spec-x:9'] },
  );
  assert.equal(out.kept.length, 1);
});

test('specs/tech/test-redundancy-audit.md rule 5: failed, silent and production-free files are never proposed', async () => {
  const out = await run([
    rec('ok.test.js', { lines: [1, 2] }),
    rec('failed.test.js', { lines: [1], failed: 1 }),
    rec('nodump.test.js', { lines: [], measured: false }),
    rec('script.test.js', { lines: [] }),
    rec('empty.test.js', { lines: [1], tests: 0 }),
  ]);
  assert.deepEqual(names(out.unmeasured), ['empty.test.js', 'failed.test.js', 'nodump.test.js', 'script.test.js']);
  assert.deepEqual(out.redundant, []);
});

test('specs/tech/test-redundancy-audit.md rule 3: citations are read by the parser of check-spec-coverage, spec by spec', async () => {
  const { citationsOf } = await load();
  const src = '// specs/tech/test-redundancy-audit.md rules 4-5 and 7\n';
  assert.deepEqual([...citationsOf(src, new Set(['test-redundancy-audit']))].sort(), [
    'test-redundancy-audit:4', 'test-redundancy-audit:5', 'test-redundancy-audit:7',
  ]);
});

const duplicates = async (sources) => {
  const { extractTests, findDuplicateTests } = await load();
  const tests = Object.entries(sources).flatMap(([file, src]) => extractTests(src, file, new Set(['demo-spec'])));
  return findDuplicateTests(tests);
};
const body = (n) => `() => { const a = build(${n}); const b = other(a, 'x${n}'); assert.equal(price(a, b), ${n * 2}); assert.ok(b.items.length > 0); }`;

test('specs/tech/test-redundancy-audit.md rule 7: identical bodies in two files are paired as exact duplicates', { skip: NO_PARSER }, async () => {
  const groups = await duplicates({
    'a.test.js': `test('one', ${body(3)});`,
    'b.test.js': `test('two', ${body(3)});`,
  });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].kind, 'exact');
  assert.deepEqual(groups[0].members.map((m) => m.file).sort(), ['a.test.js', 'b.test.js']);
});

test('specs/tech/test-redundancy-audit.md rule 7: bodies that differ only by literals are a shape group, not an exact one', { skip: NO_PARSER }, async () => {
  const groups = await duplicates({ 'a.test.js': `test('one', ${body(3)});\ntest('two', ${body(4)});` });
  assert.deepEqual(groups.map((g) => g.kind), ['shape']);
});

test('specs/tech/test-redundancy-audit.md rule 7: bodies that differ in structure are not paired', { skip: NO_PARSER }, async () => {
  const groups = await duplicates({
    'a.test.js': `test('one', ${body(3)});\ntest('two', () => { const a = build(3); for (const x of a.items) { assert.ok(check(x)); assert.equal(price(x), 1); } assert.equal(a.total, 9); });`,
  });
  assert.deepEqual(groups, []);
});

test('specs/tech/test-redundancy-audit.md rule 7: a body too small to be telling is never reported', { skip: NO_PARSER }, async () => {
  const groups = await duplicates({ 'a.test.js': "test('one', () => assert.ok(a));\ntest('two', () => assert.ok(a));" });
  assert.deepEqual(groups, []);
});

test('specs/tech/test-redundancy-audit.md rule 7: the same title citing the same rule is paired, a different rule is not', { skip: NO_PARSER }, async () => {
  const same = await duplicates({
    'a.test.js': "// specs/x/" + "demo-spec.md\ntest('rule 4 rounds half up', () => { call(1); });",
    'b.test.js': "// specs/x/" + "demo-spec.md\ntest('rule 4 rounds half up', () => { call(2); other(3); });",
  });
  assert.deepEqual(same.map((g) => g.kind), ['title-rule']);
  const other = await duplicates({
    'a.test.js': "// specs/x/" + "demo-spec.md\ntest('rule 4 rounds half up', () => { call(1); });",
    'b.test.js': "// specs/x/" + "demo-spec.md\ntest('rule 4 rounds half up', () => { call(2); other(3); });\n// demo-" + "spec rule 5\ntest('rule 4 rounds half up', () => {});",
  });
  assert.equal(other.filter((g) => g.kind === 'title-rule').length, 1);
});

test('specs/tech/test-redundancy-audit.md rule 5: a failed file, or one whose tests were all skipped, never stands in for another', async () => {
  const out = await run([
    rec('failed.test.js', { lines: [1, 2, 3], failed: 1, ms: 50 }),
    rec('small.test.js', { lines: [1, 2], ms: 1 }),
  ].concat([{ ...rec('allskip.test.js', { lines: [1, 2, 3], tests: 2, ms: 40 }), skipped: 2 }]));
  assert.deepEqual(names(out.kept), ['small.test.js'], 'the only covering file is kept: the failed and the skipped ones cover nothing');
  assert.deepEqual(out.redundant, []);
  assert.deepEqual(names(out.unmeasured), ['allskip.test.js', 'failed.test.js']);
  assert.equal(out.unmeasured.find((u) => u.file === 'allskip.test.js').reason, 'every test was skipped');
});

test('specs/tech/test-redundancy-audit.md rule 5: the order is the measured duration, the dearest file first', () => {
  const spec = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'specs', 'tech', 'test-redundancy-audit.md'), 'utf8');
  assert.doesNotMatch(spec, /duration × flakiness/, 'the spec no longer promises a flakiness factor the code does not read');
  assert.match(spec, /measured duration/);
});

test('specs/tech/test-redundancy-audit.md rule 3: the audit counts citing files from the gate\'s own list, plugin fixtures excluded', async () => {
  const { citingFiles } = await load();
  const gate = await import(path.join(AUDIT, '..', 'check-spec-coverage.mjs'));
  const root = path.join(__dirname, '..', '..', '..');
  assert.deepEqual(citingFiles(root), gate.citationFiles(root));
  const fixtures = citingFiles(root).filter((f) => /^server\/src\/plugins\/[^/]+\/tests\//.test(f) && !f.endsWith('.test.js'));
  assert.deepEqual(fixtures, [], 'a plugin tests/ fixture is not a citing file');
  // The exclusion is only proved while some shipped plugin has such a fixture (none in a tree without plugins).
  const pluginsDir = path.join(root, 'server', 'src', 'plugins');
  const hasFixture = fs.readdirSync(pluginsDir).some((id) => {
    const dir = path.join(pluginsDir, id, 'tests');
    return fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith('.js') && !f.endsWith('.test.js'));
  });
  if (listPlugins().length) assert.ok(hasFixture, 'the tree still has such a fixture');
  assert.doesNotMatch(fs.readFileSync(path.join(AUDIT, 'run.mjs'), 'utf8'), /readdirSync/, 'run.mjs has no walk of its own');
});

test('specs/tech/test-redundancy-audit.md rule 5: the families count their redundant files', () => {
  assert.match(fs.readFileSync(path.join(AUDIT, 'run.mjs'), 'utf8'), /agg\.redundantFiles \+= 1/);
});

test('specs/tech/test-redundancy-audit.md rule 2: the Vitest coverage provider is installed under the work dir, without scripts, never in a package', async () => {
  const tools = await import(path.join(AUDIT, 'tools.mjs'));
  const root = path.join(__dirname, '..', '..', '..');
  ['pkg-one', 'nested/pkg-two'].forEach((dir) => {
    const prefix = tools.providerPrefix(path.join(root, dir));
    assert.ok(prefix.startsWith(tools.WORK + path.sep), `${dir}: the prefix is under the gitignored work dir`);
    assert.ok(!prefix.startsWith(path.join(root, dir) + path.sep), `${dir}: not inside the package`);
  });
  const env = tools.providerEnv('/some/prefix');
  assert.equal(env.TEST_AUDIT_PROVIDER_PREFIX, '/some/prefix');
  assert.equal(env.VITEST_SKIP_INSTALL_CHECKS, '1');
  assert.match(env.NODE_OPTIONS, /--import=file:\/\/\/.*provider-register\.mjs/);
  const source = fs.readFileSync(path.join(AUDIT, 'tools.mjs'), 'utf8');
  assert.match(source, /'--ignore-scripts'/);
  assert.match(source, /\{ cwd: prefix,/, 'npm runs in the prefix, not in the package');
  assert.doesNotMatch(source, /cwd: pkgDir/);
  const hooks = await import(path.join(AUDIT, 'provider-hooks.mjs'));
  hooks.initialize({ prefix: '/some/prefix' });
  const seen = [];
  const next = (specifier) => { seen.push(specifier); return { url: specifier }; };
  hooks.resolve('@vitest/coverage-v8', {}, next);
  hooks.resolve('@vitest/coverage-v8/browser', {}, next);
  hooks.resolve('vitest/node', {}, next);
  assert.match(seen[0], /^file:\/\/\/some\/prefix\/node_modules\/@vitest\/coverage-v8\/dist\/index\.js$/);
  assert.match(seen[1], /dist\/browser\.js$/);
  assert.equal(seen[2], 'vitest/node', 'any other specifier is untouched');
});
