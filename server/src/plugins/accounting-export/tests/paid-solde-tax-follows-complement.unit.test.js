// specs/accounting/accounting-books-the-money-collected.md rules 13, 20 and platform-added-guests-tourist-tax rule 31 (round 3 loop 2, 2026-12-10: tourist-tax-d2, accounting-export-d1) and
// specs/payments/reservation-refunds.md rules 38, 40 and 54 — a paid solde that follows the platform's statement follows ONLY its figures (brut, options,
// commission): the tax part of it stays what the solde collected. A party change after the payout never rewrites the paid solde nor its exported
// entry; what the added guests owe is asked in the arrival complement, even with no brut typed.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PCT, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, PLATFORM, S, C, fiche, put, pay, rowOf, entry, journal,
} = require('./journalFixture');

const TAX = '46710000';

async function withBrut(stay, extra = 50) {
  const gross = r2(rowOf(stay.id).finalPrice + extra);
  await put(stay, { platformGrossAmount: gross, platformCommissionAmount: r2(gross * 0.15) });
}

test('accounting-export-d1 — reversing platform, no brut, 2 → 3 adults after the payout: the solde and its booked entry stay, the added tax is asked at arrival', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.reversed, {});
  pay(stay.id, S);
  const before = rowOf(stay.id);
  assert.equal(before.touristTaxTotal, 4.8);
  const juneBefore = JSON.stringify(journal(stay.id));
  await put(stay, { adults: 3 });
  const after = rowOf(stay.id);
  assert.equal(after.balanceAmount, before.balanceAmount, 'the paid solde keeps what the platform paid');
  assert.equal(after.touristTaxTotal, 7.2);
  assert.equal(after.touristTaxAddedGuestsAmount, 2.4, 'the added guest owes his tax');
  assert.equal(after.complementAmount, 2.4, 'the added tax alone: a platform sale with no brut bills no supplement');
  assert.equal(JSON.stringify(journal(stay.id)), juneBefore, 'the exported solde entry is byte-identical');
  assert.equal(entry(stay.id, 'balance')[TAX], 4.8);
  pay(stay.id, C);
  assert.equal(entry(stay.id, 'complement')[TAX], 2.4, 'the complement books the added guest\'s tax');
});

test('d2 — counts-as-direct channel with a brut, 2 → 1 adult after the payout: the paid solde and its entry stay', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.ownReversed, {});
  await withBrut(stay, 37.5);
  pay(stay.id, S);
  const before = rowOf(stay.id);
  const soldeBefore = JSON.stringify(entry(stay.id, 'balance'));
  await put(stay, { adults: 1 });
  assert.equal(rowOf(stay.id).balanceAmount, before.balanceAmount);
  assert.equal(JSON.stringify(entry(stay.id, 'balance')), soldeBefore, 'the booked entry is not rewritten');
  assert.equal(entry(stay.id, 'taxFall') === null, false, 'the tax that fell is settled by its own entry, never inside the solde');
  await put(stay, { adults: 2 });
  assert.equal(rowOf(stay.id).balanceAmount, before.balanceAmount);
  assert.equal(JSON.stringify(entry(stay.id, 'balance')), soldeBefore, 'back to two adults: still the same entry');
  assert.equal(entry(stay.id, 'taxFall'), null, 'the fall and its mirror of the same day cancel out (accounting-books rule 28)');
});

test('d2 — reversing platform, percentage, brut 650, payout 682,52 marked, a child added after: the solde stays 682,52 and 32,52 of tax', async () => {
  const stay = fiche(PCT, PLATFORM.reversed, { adults: 2, platformGrossAmount: 650 });
  pay(stay.id, S);
  const before = rowOf(stay.id);
  assert.equal(before.balanceAmount, 682.52);
  const juneBefore = JSON.stringify(journal(stay.id));
  await put(stay, { children: 1 });
  assert.equal(rowOf(stay.id).balanceAmount, 682.52);
  assert.equal(rowOf(stay.id).balancePaid, 1);
  assert.equal(JSON.stringify(journal(stay.id)), juneBefore);
  assert.equal(entry(stay.id, 'balance')[TAX], 32.52);
});

test('d2 — reversing platform, per person, brut, 3 → 2 adults after the payout: the paid solde and its entry stay', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.reversed, { adults: 3, platformGrossAmount: 650 });
  pay(stay.id, S);
  const before = rowOf(stay.id);
  const soldeBefore = JSON.stringify(entry(stay.id, 'balance'));
  await put(stay, { adults: 2 });
  assert.equal(rowOf(stay.id).balanceAmount, before.balanceAmount);
  assert.equal(JSON.stringify(entry(stay.id, 'balance')), soldeBefore);
});
