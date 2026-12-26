// specs/pricing/pricing-components.md §3 rules 65, 66 and 72 — static guards against a formula coming back: the VAT split lives in
// `domains/pricing/utils/pricing/vat/` (rules 61-62), what a platform pays out lives in `domains/pricing/utils/pricing/platformPayment.js` (rule 70) and
// every refund cap, trop-perçu and requalification figure lives in `domains/pricing/utils/pricing/refunds/` (rule 72).
//
// Each guard scans the application sources (tests excluded, comments stripped) for its patterns outside its home and
// compares the hits with its allow-list, `fixtures/no-duplicate-formulas/<guard>.json`: `[{ file, text, count?, removedBy,
// reason }]`, one entry per distinct line still waiting for the PR that removes it (`count` when the same line repeats in
// the file). The comparison is a multiset: a second copy of a listed line fails. A hit that is not listed fails; a listed copy
// that is gone fails too (the entry is removed with it). THE LISTS MUST BE EMPTY AT THE END OF PR C.
// Every guard is declared in `helpers/formulaGuards.js` (patterns as shapes, home, scope, a probe per pattern); the scan and
// the judgement are `helpers/formulaScan.js`, proved below on synthetic sources (planted copies), not on the real tree.
// The lists are regenerated from the final tree with `node server/src/tests/helpers/regenerateFormulaAllowLists.js --write`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { skipWithout } = require('../plugins/sdk/testing');
const { GUARDS, plugin } = require('./helpers/formulaGuards');
const { sources, clientSources } = require('./helpers/formulaSources');
const { hitsOfFiles, hitsOfClient, judge, keyOf } = require('./helpers/formulaScan');

const SRC = path.join(__dirname, '..');
const LISTS = path.join(__dirname, 'fixtures', 'no-duplicate-formulas');

const tree = sources();
const clientTree = clientSources();

for (const guard of GUARDS) {
  const allowed = JSON.parse(fs.readFileSync(path.join(LISTS, `${guard.name}.json`), 'utf8'));
  test(`rule 66 — ${guard.name}: every entry of the allow-list names the copy, the PR that removes it and why it waits`, () => {
    assert.ok(Array.isArray(allowed));
    for (const entry of allowed) {
      assert.ok(['file', 'removedBy', 'text', 'reason'].every((key) => key in entry), keyOf(entry));
      assert.ok(Object.keys(entry).every((key) => ['file', 'text', 'count', 'removedBy', 'reason'].includes(key)), keyOf(entry));
      assert.match(entry.removedBy, /^PR (B|C)\b/, keyOf(entry));
      assert.ok(entry.reason.length > 10, keyOf(entry));
      if ('count' in entry) assert.ok(Number.isInteger(entry.count) && entry.count > 1, keyOf(entry));
    }
  });
  test(`rule 66 — ${guard.name}: no copy of the formula outside its home but the listed ones, none listed that is gone`, () => {
    const { unlisted, stale } = judge([...hitsOfFiles(tree, guard), ...hitsOfClient(clientTree, guard)], allowed);
    assert.deepEqual(unlisted, [], 'a copy of the formula: call its home, do not write it again');
    assert.deepEqual(stale, [], 'a listed copy is gone: regenerate the lists');
  });
}

test('rule 66 — each pattern of each guard catches its probe line, and no guard flags a clean line', () => {
  for (const { name, rules, patterns } of GUARDS) {
    for (const { re, probe } of rules) {
      for (const line of [].concat(probe)) assert.ok(re.test(line), `${name}: ${re} misses « ${line} »`);
    }
    for (const clean of ['const total = amount + other;', 'const cents = 100;', 'const n = items.length * 2;', 'return a - b;']) {
      assert.ok(!patterns.some((pattern) => pattern.test(clean)), `${name} flags a clean line: ${clean}`);
    }
  }
});

test('rule 66 — the date guard\'s allow-list holds only the guest app\'s sites, which PR C moves with the J-7 rebuild (every other site reads the stay clock)', () => {
  const dates = JSON.parse(fs.readFileSync(path.join(LISTS, 'dates.json'), 'utf8'));
  for (const entry of dates) {
    assert.equal(entry.removedBy, 'PR C');
    assert.ok(entry.file.startsWith(`${plugin('guest-app')}/`), `${entry.file} still compares dates outside the stay clock`);
  }
});

// specs/pricing/pricing-components.md rule 128
test('rule 128 — a build output under dist is not scanned, the guards judge source code only', () => {
  const os = require('node:os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'formula-sources-'));
  try {
    fs.mkdirSync(path.join(root, 'apps', 'x', 'dist'), { recursive: true });
    fs.writeFileSync(path.join(root, 'apps', 'x', 'dist', 'a.js'), 'const l=(t+.055)/1.055;');
    fs.writeFileSync(path.join(root, 'apps', 'x', 'b.js'), 'const ok = 1;');
    assert.deepEqual(Object.keys(sources(root)), ['apps/x/b.js']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// specs/tech/architecture-boundaries.md rule 16 — the money, dates and families guards read the browser too.
// The not-clean lists name client files of these plugins: a cell that ships none of them cannot read those files.
const CLIENT_PLUGINS = skipWithout(['gift-vouchers', 'hourly-resources', 'meetch']);

test('rule 16 — the browser is scanned: a planted rounding in a client file is a copy, the not-clean files are held to their count, the display home is not a copy', { skip: CLIENT_PLUGINS }, () => {
  const money = GUARDS.find((g) => g.name === 'money');
  assert.ok(GUARDS.filter((g) => g.client).map((g) => g.name).sort().join() === 'dates,families,money', 'only the three guards read client/src');
  const planted = { 'client/src/components/Planted.jsx': 'const total = Math.round(a * 100) / 100;', 'client/src/utils/formatters.js': 'const r = Math.round(n * 100) / 100;', [Object.keys(money.client.notClean)[0]]: 'const r = Math.round(n * 100) / 100;' };
  assert.deepEqual(hitsOfClient(planted, money).map((h) => h.file), ['client/src/components/Planted.jsx'], 'an excused file within its count is not reported');
  assert.deepEqual(hitsOfClient(planted, GUARDS.find((g) => g.name === 'vat')), [], 'a guard that does not read the browser finds nothing there');
  const real = Object.keys(clientTree);
  assert.ok(real.length > 300 && real.every((f) => f.startsWith('client/src/') && !/__tests__|\.test\./.test(f)), 'the real client tree: sources only');
  GUARDS.filter((g) => g.client).forEach((g) => Object.keys(g.client.notClean).forEach((f) => assert.ok(clientTree[f], `${g.name}: ${f} is not a client file any more — remove it from the not-clean list`)));
});

test('rule 16 — every not-clean client file still holds a copy of the formula it is excused from (the list never outlives its copies)', { skip: CLIENT_PLUGINS }, () => {
  GUARDS.filter((g) => g.client).forEach((g) => Object.keys(g.client.notClean).forEach((f) => {
    assert.equal(hitsOfFiles({ [f]: clientTree[f] }, { ...g, scope: null, isHome: () => false }).length, g.client.notClean[f], `${g.name}: ${f} holds another number of copies, update its count (never raise it)`);
  }));
});

test('rule 16 — a copy planted in an excused client file is reported', { skip: CLIENT_PLUGINS }, () => {
  GUARDS.filter((g) => g.client).forEach((g) => Object.entries(g.client.notClean).forEach(([file, count]) => {
    const line = g.rules[0].probe;
    const copies = Array.from({ length: count + 1 }, () => [].concat(line)[0]).join('\n');
    assert.equal(hitsOfClient({ [file]: copies }, g).length, 1, `${g.name}: one copy beyond the ${count} of ${file} is reported`);
    assert.equal(hitsOfClient({ [file]: copies.split('\n').slice(0, count).join('\n') }, g).length, 0, `${g.name}: ${file} within its count is not`);
  }));
});
