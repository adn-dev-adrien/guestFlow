// specs/tech/server-test-isolation.md rule 33 — check-test-dates sets aside a line rewritten around dates the file already held
// (a moved file, a rewritten require), and still names a date copied once more than the known file holds it.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'check-test-dates.mjs')).href);
const TODAY = '2026-12-14'; // date-literal-ok: the injected today of the pure filter

test('rule 33: a rewritten line keeping a known date is set aside; a new date and an extra copy are not', async () => {
  const { dropRewrittenDateLines } = await load();
  const known = ["const api = require('../api');", "seed('2027-03-01');", "seed('2027-03-02');"].join('\n'); // date-literal-ok: fixture text
  const head = ["const { financeApi } = require('../services/financeApi');", "financeApi.seed('2027-03-01');", "financeApi.seed('2027-03-02');",
    "financeApi.seed('2027-03-02');", "financeApi.seed('2027-04-09');"].join('\n'); // date-literal-ok: fixture text
  const files = [{ file: 'a.test.js', content: head, added: head.split('\n').map((text, i) => ({ line: i + 1, text })) }];
  const [out] = dropRewrittenDateLines(files, () => [known], TODAY);
  assert.deepEqual(out.added.map((a) => a.line), [1, 3, 4, 5]);
});

test('rule 33: with no known version (a new file), every dated line stays named', async () => {
  const { dropRewrittenDateLines } = await load();
  const head = "seed('2027-03-01');"; // date-literal-ok: fixture text
  const [out] = dropRewrittenDateLines([{ file: 'b.test.js', content: head, added: [{ line: 1, text: head }] }], () => [], TODAY);
  assert.equal(out.added.length, 1);
});
