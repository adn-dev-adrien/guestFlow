// specs/settings/settings-fewer-fields.md rule 9 — the line under each deposit setting is the server's, and it follows the engine's chain:
// the general switch outranks the property's and the platform's; the lines decide nothing, the engine's predicate is the one they read.
const test = require('node:test');
const assert = require('node:assert/strict');

const depositRule = require('../domains/settings/utils/depositRule');
const { isDepositFlagOff } = require('../domains/settings/utils/directPaymentPolicy');
const { shapeResponse } = require('../domains/settings/utils/settingsResponse');

test('isDepositFlagOff: only a stored value other than 1 is off; absent or null counts as on, like the engine', () => {
  assert.equal(isDepositFlagOff(0), true);
  assert.equal(isDepositFlagOff('0'), true);
  assert.equal(isDepositFlagOff(1), false);
  assert.equal(isDepositFlagOff(null), false);
  assert.equal(isDepositFlagOff(undefined), false);
});

test('general: one line for each state of the switch', () => {
  const lines = depositRule.general();
  assert.match(lines.on, /acompte de chaque logement/);
  assert.match(lines.off, /^Aucun acompte/);
});

test('property and platform: with the general switch on, each state has its own line', () => {
  const property = depositRule.property({ generalOff: false });
  assert.notEqual(property.on, property.off);
  const platform = depositRule.platform({ generalOff: false });
  assert.notEqual(platform.on, platform.off);
});

test('property and platform: with the general switch off, both states say the general one wins', () => {
  for (const lines of [depositRule.property({ generalOff: true }), depositRule.platform({ generalOff: true })]) {
    assert.equal(lines.on, lines.off);
    assert.match(lines.on, /Réglage général sur « Aucun acompte »/);
  }
});

test('GET /api/settings carries derived.depositRule.general', () => {
  const body = shapeResponse({ id: 1, directDepositEnabled: 1 });
  assert.deepEqual(body.derived.depositRule.general, depositRule.general());
});
