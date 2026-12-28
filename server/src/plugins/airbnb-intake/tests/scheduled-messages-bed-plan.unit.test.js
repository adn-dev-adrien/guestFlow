// specs/emails/pre-arrival-app-entries.md rule 6 — the scheduled messages say the property has a bed plan to the core's renderer, only when the guest app's link provider says so
// and the property is in the app. Fictitious data.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const sm = require('../scheduledMessages');

function flagsSentBy(link) {
  const db = new Database(':memory:');
  sm.copyMigrations[0].up(db);
  const calls = [];
  sm.build({
    properties: () => [{ id: 1, name: 'Gîte' }],
    render: (args) => { calls.push(args); return { ok: true, text: 'Bonjour', leftOut: [] }; },
    link,
    copies: sm.copiesTable(db),
  });
  return calls.map((c) => c.extraFlags.hasBedPlanGeneric);
}

const urlFor = (propertyId, code) => `https://app.example.com/a/${code}`;

test('rule 6: a property with a bed plan carries the flag on all four messages', () => {
  assert.deepEqual(flagsSentBy({ urlFor, hasBedPlan: () => true }), [true, true, true, true]);
});

test('rule 6: no plan, no provider answer, or a property out of the app: the flag is false', () => {
  assert.deepEqual(flagsSentBy({ urlFor, hasBedPlan: () => false }), [false, false, false, false]);
  assert.deepEqual(flagsSentBy({ urlFor }), [false, false, false, false], 'a provider that does not answer the question');
  assert.deepEqual(flagsSentBy({ urlFor: () => '', hasBedPlan: () => true }), [false, false, false, false]);
  assert.deepEqual(flagsSentBy(null), [false, false, false, false]);
});
