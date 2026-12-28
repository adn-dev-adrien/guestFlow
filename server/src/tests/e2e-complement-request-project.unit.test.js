// specs/payments/complement-payment-request.md §7 — the E2E spec that connects a payment provider (global state) runs in a project of its own, after the bank projects and
// before the VAT chain, never in the main project nor beside online-payment.spec.js, which reads a database with no provider.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { PROJECTS } = require(path.join(__dirname, '..', '..', '..', 'e2e', 'projects.js'));
const project = (name) => PROJECTS.find((p) => p.name === name);
const matches = (re, file) => (Array.isArray(re) ? re : [re]).some((r) => r.test(file));
const file = '/repo/e2e/specs/reservations/complement-request.spec.js';

test('the complement request spec has its own project, after the bank projects, before the VAT chain', () => {
  assert.ok(matches(project('chromium').testIgnore, file));
  assert.ok(matches(project('complement-request').testMatch, file));
  assert.deepEqual(project('complement-request').dependencies, ['bank-link-any-fiche']);
  // test-suite-diet rule 2: one chain — the VAT chain follows it through laundry-schedule and support-access.
  assert.ok(project('laundry-schedule').dependencies.includes('complement-request'));
});
