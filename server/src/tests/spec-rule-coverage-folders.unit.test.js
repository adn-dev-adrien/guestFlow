// specs/tech/spec-rule-coverage.md rules 20 and 21 (spec reorganization, 2026-11-26) — specs live in domain
// folders (`specs/<domain>/<name>.md`), the name stays the identity, and a path that points to no file
// is caught instead of silently misleading the reader.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
const load = () => import(path.join(ROOT, 'scripts', 'check-spec-coverage.mjs'));
const loadRewrite = () => import(path.join(ROOT, 'scripts', 'rewrite-spec-paths.mjs'));
// Fixture paths are built from `S` so the coverage parser never reads them as real citations.
const S = 'specs';
const spec = (rules) => `# S\n\n## 3. Functional rules\n\n${rules}\n\n## 4. Architecture\n`;

function tree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specs-'));
  const specs = path.join(dir, 'specs');
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(specs, rel)), { recursive: true });
    fs.writeFileSync(path.join(specs, rel), text);
  }
  return specs;
}

test('rule 20 — specs are read in every folder, and the index, template and method files are not specs', async () => {
  const { readSpecEntries, specsFromMarkdown } = await load();
  const dir = tree({
    'payments/refunds.md': spec('1. A\n2. B'),
    'sas/arrival.md': spec('1. A'),
    'payments/INDEX.md': '# Payments\n',
    'INDEX.md': '# Specs\n',
    'TEMPLATE.md': spec('1. A'),
    'README.md': '# Specs\n',
  });
  const entries = readSpecEntries(dir);
  assert.deepEqual(entries.map(([f, , rel]) => [f, rel]), [
    ['refunds.md', `${S}/payments/refunds.md`],
    ['arrival.md', `${S}/sas/arrival.md`],
  ]);
  assert.deepEqual([...specsFromMarkdown(entries).keys()].sort(), ['arrival', 'refunds']);
});

test('rule 20 — two files with the same name in two folders are refused', async () => {
  const { readSpecEntries, duplicateSpecNames } = await load();
  const dir = tree({ 'payments/refunds.md': spec('1. A'), 'sas/refunds.md': spec('1. A'), 'sas/other.md': spec('1. A') });
  assert.deepEqual(duplicateSpecNames(readSpecEntries(dir)), [
    { name: 'refunds', paths: [`${S}/payments/refunds.md`, `${S}/sas/refunds.md`] },
  ]);
});

test('rule 20 — a citation names its spec by the last segment of the path, folder or not', async () => {
  const { parseCitations, rulesChangedInDiff } = await load();
  assert.deepEqual(parseCitations(`// ${S}/payments/refunds.md rules 2 and 3`), [
    { spec: 'refunds', rule: '2' }, { spec: 'refunds', rule: '3' },
  ]);
  const specsNow = new Map([['refunds', [{ id: '1' }, { id: '2' }]]]);
  const diff = `+++ b/${S}/payments/refunds.md\n+2. New rule\n+++ b/${S}/payments/INDEX.md\n+2. Not a rule\n`;
  assert.deepEqual(rulesChangedInDiff(diff, specsNow).addedRules, [{ spec: 'refunds', rule: '2', exempt: false }]);
});

test('rule 21 — a spec path that points to no file is reported, a real one is not', async () => {
  const { staleSpecPaths } = await load();
  const real = new Set([`${S}/payments/refunds.md`]);
  const source = `see ${S}/payments/refunds.md, ${S}/refunds.md and ${S}/gone.md, but not docs/${S}/x.md`;
  assert.deepEqual(staleSpecPaths(source, real), [`${S}/refunds.md`, `${S}/gone.md`]);
});

test('rule 21 — the rewrite resolves stale paths and moved relative links by name', async () => {
  const { rewrite, nameOf } = await loadRewrite();
  const index = new Map([
    ['refunds', `${S}/payments/refunds.md`],
    ['arrival', `${S}/sas/arrival.md`],
    ['tariff-recipes-plan', `${S}/pricing/tariff-recipes-plan.md`],
  ]);
  const files = new Set([...index.values()]);
  const exists = (rel) => files.has(rel);
  assert.equal(nameOf(`${S}/tariff-recipes/plan.md`), 'tariff-recipes-plan');

  const code = rewrite(`// ${S}/refunds.md rule 3 — ${S}/gone.md`, 'server/src/x.test.js', index, exists);
  assert.equal(code.text, `// ${S}/payments/refunds.md rule 3 — ${S}/gone.md`);
  assert.deepEqual(code.unresolved, [`${S}/gone.md`]);

  const doc = rewrite('[r](refunds.md#rule-3) and [a](arrival.md)', `${S}/sas/arrival.md`, index, exists);
  assert.equal(doc.text, '[r](../payments/refunds.md#rule-3) and [a](arrival.md)');
});

// specs/tech/spec-rule-coverage.md rule 22 (loop r1 R29, 2026-11-28) — the conventions of the folders are gated, and the rewrite reads every Markdown file.
test('rule 22 — the rewrite reads a Markdown file whose body never writes « specs/ », and a link to a folder counts as a link', async () => {
  const { rewrite, worthReading } = await loadRewrite();
  assert.equal(worthReading(`${S}/x/a.md`, '[a](../client/a.js)'), true, 'a spec is read for its relative links');
  assert.equal(worthReading('server/src/a.js', 'no spec cited here'), false);
  assert.equal(worthReading('server/src/a.js', `// ${S}/a.md`), true);
  const has = new Set(['client/a.js', 'integrations/dir']);
  const exists = (rel) => has.has(rel);
  const doc = rewrite('[a](../client/a.js) and [d](../integrations/dir)', `${S}/x/a.md`, new Map(), exists);
  assert.equal(doc.text, '[a](../../client/a.js) and [d](../../integrations/dir)');
  assert.equal(doc.changed, 2);
});

test('rule 22 — a relative link of a spec that resolves to nothing is named; a file or a folder is a target, an anchor, a URL and a root path are not judged', async () => {
  const { brokenRelativeLinks } = await load();
  const has = new Set([`${S}/payments/refunds.md`, 'client/src/a.js', 'integrations/dir']);
  const text = '[ok](refunds.md#r3) [up](../../client/src/a.js) [dir](../../integrations/dir) [gone](missing.md) [moved](other.md) [web](https://x.test/a.md) [top](#r1) [root](/api/x)';
  assert.deepEqual(brokenRelativeLinks(text, `${S}/payments/p.md`, (rel) => has.has(rel)), ['missing.md', 'other.md']);
});

test('rule 22 — a spec needs its line in the INDEX of its folder, and only Markdown lives under specs/', async () => {
  const { missingIndexLine, notMarkdownUnderSpecs, staleSpecPaths } = await load();
  const index = '# Payments\n\n- `refunds` — what it does. Code: `a.js`.\n- `refunds-extra` — more.\n';
  assert.equal(missingIndexLine(`${S}/payments/refunds.md`, index), false);
  assert.equal(missingIndexLine(`${S}/payments/refund.md`, index), true, 'a prefix of another name is not the name');
  assert.equal(missingIndexLine(`${S}/payments/new-spec.md`, index), true);
  assert.deepEqual(notMarkdownUnderSpecs([`${S}/emails/a.md`, `${S}/emails/a-resume.html`, 'docs/specs/b.html', 'server/a.js']), [`${S}/emails/a-resume.html`]);
  assert.deepEqual(staleSpecPaths(`mock-up ${S}/gift-voucher-offer-switcher.html and docs/${S}/x.html`, new Set()), [`${S}/gift-voucher-offer-switcher.html`], 'an .html mock-up that is gone is stale like a .md');
});
