const test = require('node:test');
const assert = require('node:assert/strict');
const { prepaidBadges } = require('../domains/pricing/utils/paymentTenders');
const { frenchEuros } = require('../shared/money');

// specs/gift-vouchers/voucher-paid-badge.md rule 1 — one badge per prepaid instrument label, the sum of its tenders.
const prepaid = (label, amountCents) => ({ method: 'prepaid', label, amountCents });

test('one voucher → « Bon cadeau · 120 € »', () => {
  assert.deepEqual(prepaidBadges([prepaid('Bon cadeau', 12000)]), [{ label: 'Bon cadeau', amountCents: 12000, text: `Bon cadeau · ${frenchEuros(120)}` }]);
});

test('two tenders of the same label are summed', () => {
  const [badge] = prepaidBadges([prepaid('Bon cadeau', 5000), prepaid('Bon cadeau', 2500)]);
  assert.equal(badge.amountCents, 7500);
});

test('several labels → several badges, in order of appearance', () => {
  assert.deepEqual(prepaidBadges([prepaid('Bon cadeau', 1000), prepaid('Carte cadeau', 2000)]).map((b) => b.label), ['Bon cadeau', 'Carte cadeau']);
});

test('money tenders are not badges; the part paid by card is left out', () => {
  assert.deepEqual(prepaidBadges([{ method: 'card', amountCents: 4000 }, prepaid('Bon cadeau', 3000)]).map((b) => b.amountCents), [3000]);
});

test('no tender, no prepaid tender, or no list → []', () => {
  assert.deepEqual(prepaidBadges([]), []);
  assert.deepEqual(prepaidBadges([{ method: 'card', amountCents: 1 }]), []);
  assert.deepEqual(prepaidBadges(undefined), []);
});

test('a prepaid tender without label falls back to the method label', () => {
  assert.equal(prepaidBadges([{ method: 'prepaid', amountCents: 1000 }])[0].label, 'Prépayé');
});
