// specs/accounting/accounting-books-the-money-collected.md rule 20 (preview == save after the party change, loop 2 round 4, 2026-12-10: tourist-tax-e4) —
// a reversing platform stay with a brut, solde paid, party changed after the payout: the fiche REOPENED (its live quote is read with the frozen tax) shows
// the very « Versement » and total the save stored and the payout paid, never the quote of before the rule.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PCT, preview, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, PLATFORM, S, fiche, put, pay, rowOf,
} = require('./journalFixture');

for (const [label, property, party, change, final, solde] of [
  ['per person 3a → 2a', NO_ACOMPTE, { adults: 3 }, { adults: 2 }, 652.4, 657.2],
  ['percentage 3a → 2a', PCT, { adults: 3 }, { adults: 2 }, 648.02, 680.48],
  ['percentage 2a → 2a+1c', PCT, { adults: 2 }, { children: 1 }, 700.88, 682.52],
]) {
  test(`e4 — CanalRev brut 650, ${label} after the payout: the reopened fiche quotes the stored, paid figures`, async () => {
    const stay = fiche(property, PLATFORM.reversed, { ...party, platformGrossAmount: 650 });
    pay(stay.id, S);
    await put(stay, change);
    const stored = rowOf(stay.id);
    assert.equal(r2(stored.finalPrice), final);
    assert.equal(r2(stored.balanceAmount), solde);
    const quote = await preview(stay);
    assert.equal(r2(quote.finalPrice), r2(stored.finalPrice), 'the total of the live quote of the saved stay = the stored one');
    assert.equal(r2(quote.balanceAmount), r2(stored.balanceAmount), 'the « Versement » = the paid solde');
  });
}
