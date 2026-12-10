// specs/plugins/plugin-removal-resilience.md rules 3, 4, 19 and 32 (loop 2 round 4 suites-ci-e4) — the core test that reads the domain-privatization
// manifest keeps its lookup in a variable (`const manifest = manifests.find(...)`) and dereferences it later: with the plugin removed it threw
// (`Cannot read properties of undefined`), the one real red of the nightly removal matrix. The test is now skipped without the plugin, and the
// rule-19 identity guard names a lookup kept in a variable (its own self-test is in plugin-removal-matrix).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

test('rule 32 (rules 3, 4): the surfaces test of domain-privatization is skipped without the plugin', () => {
  const source = fs.readFileSync(path.join(__dirname, 'plugin-surfaces-wording.unit.test.js'), 'utf8');
  assert.match(source, /domain-privatization points at Paramètres › Intégrations', \{ skip: skipWithout\(\['domain-privatization'\]\) \}/);
});

test('rule 32 (rule 19): the guard reads a lookup kept in a variable, so the surfaces test could not slip through again', () => {
  const matrix = fs.readFileSync(path.join(__dirname, 'plugin-removal-matrix.unit.test.js'), 'utf8');
  assert.match(matrix, /const manifest = manifests\.find\(\(m\) => m\.id === 'neat'\)/);
});
