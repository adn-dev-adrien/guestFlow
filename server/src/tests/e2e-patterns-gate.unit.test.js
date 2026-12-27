// specs/tech/test-suite-diet.md rule 9 — the gate refuses the E2E patterns that made the suite flaky, each with its file and line.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const find = async (source) => (await import(pathToFileURL(path.join(ROOT, 'scripts', 'check-e2e-patterns.mjs')).href)).findRefusedPatterns(source, 'e2e/specs/x/a.spec.js');

const REFUSED = [
  ['waitForTimeout', 'await page.waitForTimeout(500);'],
  ['mouse.wheel', 'await page.mouse.wheel(0, 400);'],
  ['boundingBox', 'const box = await el.boundingBox();'],
  ['getBoundingClientRect', 'el.evaluate((n) => n.getBoundingClientRect().width);'],
  ['toHaveCSS', "await expect(el).toHaveCSS('color', 'red');"],
];

for (const [pattern, line] of REFUSED) {
  test(`test-suite-diet rule 9: ${pattern} is refused with its file and line`, async () => {
    const hits = await find(`const a = 1;\n${line}\n`);
    assert.deepEqual(hits, [{ file: 'e2e/specs/x/a.spec.js', line: 2, pattern }]);
  });
}

test('test-suite-diet rule 9: toHaveCount(3) passes, toHaveCount(12) is refused', async () => {
  assert.deepEqual(await find('await expect(rows).toHaveCount(3);'), []);
  assert.deepEqual(await find('await expect(rows).toHaveCount(0);'), []);
  const hits = await find('x;\nawait expect(rows).toHaveCount(12);');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 2);
  assert.match(hits[0].pattern, /toHaveCount\(12\)/);
});

test('test-suite-diet rule 9: a screenshot is accepted only as a literal under test-results/', async () => {
  assert.deepEqual(await find("await page.screenshot({ path: 'test-results/a.png' });"), []);
  assert.deepEqual(await find('await page.screenshot({\n  fullPage: true,\n  path: `test-results/${name}.png`,\n});'), []);
  for (const bad of ["path: '/tmp/a.png'", 'path: outPath', "path: path.join(dir, 'a.png')", "path: 'shots/a.png'"]) {
    const hits = await find(`await page.screenshot({ ${bad} });`);
    assert.equal(hits.length, 1, bad);
    assert.equal(hits[0].pattern, 'screenshot path outside test-results/');
  }
  assert.deepEqual(await find('await page.screenshot({ fullPage: true });'), []);
});

test('test-suite-diet rule 9: a comment that names a pattern is not a use, a clean source passes, several hits are all reported', async () => {
  assert.deepEqual(await find('// never waitForTimeout( here\n * boundingBox( is banned\nawait expect(page.getByText("x")).toBeVisible();'), []);
  const hits = await find('await page.waitForTimeout(1);\nawait page.waitForTimeout(2);');
  assert.deepEqual(hits.map((h) => h.line), [1, 2]);
});
