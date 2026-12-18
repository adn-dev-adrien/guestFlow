// specs/plugins/meetch-cancellation-insurance.md rule 16 — the fiche tells a failure in French: Meetch's own text
// follows a French lead, an outage is named, a data refusal is already ours.
const test = require('node:test');
const assert = require('node:assert/strict');

const { failureMessage } = require('../controller');

test('rule 16 — a refusal quotes Meetch after a French lead', () => {
  assert.equal(failureMessage({ errorKind: 'refused', lastError: 'Exceeded delay' }), 'Refus de Meetch : Exceeded delay');
  assert.equal(failureMessage({ errorKind: 'refused', lastError: '' }), 'Refus de Meetch.');
});

test('rule 16 — an outage is named, whatever the raw error', () => {
  assert.equal(failureMessage({ errorKind: 'transient', lastError: 'boom' }), 'Meetch ne répond pas. Nouvelle tentative automatique.');
});

test('rule 16 — a data refusal keeps its own French message', () => {
  assert.equal(failureMessage({ errorKind: 'data', lastError: 'E-mail du client manquant.' }), 'E-mail du client manquant.');
});
