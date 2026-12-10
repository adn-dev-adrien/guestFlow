// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 33 (round 4 loop 2, 2026-12-10: tourist-tax-e8; completes rules 4 and 5) — a party that SHRANK in adults after
// the sale owes no « Complément de taxe de séjour »: the sold party's tax is the tax sold, and the cents a percentage unit rounds to when the head count moves are not a
// sale (3 adults → 2 on a reversing percentage stay with a brut asked 0,06 €). The child removed on a percentage property (rule 5, D12, 10,88 €) is unchanged.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PCT, preview, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  PLATFORM, S, fiche, put, pay, rowOf,
} = require('./journalFixture');

for (const [label, platform, paid] of [
  ['reversing platform, solde paid', PLATFORM.reversed, true],
  ['reversing platform, unpaid', PLATFORM.reversed, false],
  ['remitting platform, unpaid', PLATFORM.remitted, false],
]) {
  test(`e8 — ${label}, brut 650, 3 adults → 2: no added-guests tax, no complement`, async () => {
    const stay = fiche(PCT, platform, { adults: 3, platformGrossAmount: 650 });
    if (paid) pay(stay.id, S);
    await put(stay, { adults: 2 });
    const row = rowOf(stay.id);
    assert.equal(r2(row.touristTaxAddedGuestsAmount), 0);
    assert.equal(r2(row.complementAmount), 0);
    const quote = await preview(stay);
    assert.equal(r2(quote.touristTaxAddedGuestsAmount), 0);
    assert.equal(r2(quote.complementAmount), 0);
  });
}

test('e8 — D12 unchanged: a child removed on a reversing percentage stay still asks its 10,88 €', async () => {
  const stay = fiche(PCT, PLATFORM.reversed, { adults: 2, children: 1, platformGrossAmount: 650 });
  await put(stay, { children: 0 });
  assert.equal(r2(rowOf(stay.id).touristTaxAddedGuestsAmount), 10.88);
  assert.equal(r2(rowOf(stay.id).complementAmount), 10.88);
});

test('e8 — an adult really added still asks his tax', async () => {
  const stay = fiche(PCT, PLATFORM.reversed, { adults: 2, platformGrossAmount: 650 });
  await put(stay, { adults: 3 });
  assert.equal(r2((await preview(stay)).touristTaxAddedGuestsAmount), r2(rowOf(stay.id).touristTaxAddedGuestsAmount));
});
