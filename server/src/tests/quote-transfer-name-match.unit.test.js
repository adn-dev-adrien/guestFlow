// specs/payments/quote-full-or-installments.md rule 18 — the guest's name is matched as whole words: « Martin » is not « MARTINEZ ». Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { nameInTexts } = require('../domains/pricing/utils/quoteTransferMatching');

test('rule 18 — a name inside a longer word does not match', () => {
  assert.equal(nameInTexts('Martin', ['VIR M. MARTINEZ']), false);
  assert.equal(nameInTexts('Dupont', ['DUPONTEL SARL']), false);
});

test('rule 18 — the whole word matches, accents and case ignored', () => {
  assert.equal(nameInTexts('Martin', ['VIR M. MARTIN séjour']), true);
  assert.equal(nameInTexts('Lefèvre', ['virement LEFEVRE']), true);
  assert.equal(nameInTexts('Le Gall', ['MME LE GALL']), true);
  assert.equal(nameInTexts('Martin', [null, 'x', 'MARTIN']), true);
  assert.equal(nameInTexts('', ['MARTIN']), false);
});
