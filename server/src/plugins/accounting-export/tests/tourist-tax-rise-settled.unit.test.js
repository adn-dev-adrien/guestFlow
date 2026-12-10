// specs/accounting/accounting-books-the-money-collected.md rule 21 (round 4 third pass of loop 2, 2026-12-10: accounting-export-e2; the twin of tourist-tax-d1) — a
// tourist tax that RISES after it was collected is booked on 46710000 whatever carries it: a complement (whole, never capped below the rise), or the dated signed
// entry when no money is due. Σ 46710000 of the stay = the tax the report declares on the shapes the audit found (q4 party lowered then restored before the
// payout, q5/q7 a child who does not come on a direct percentage stay, q6 a complement capped at its own amount).
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PCT, reportOf, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, PLATFORM, S, C, fiche, put, pay, rowOf, entriesOf, entry,
} = require('./journalFixture');

const TAX = '46710000';
const taxBooked = (id) => r2(entriesOf(id).reduce((sum, e) => sum + e.lines.filter((l) => l.compte === TAX)
  .reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0), 0));
const brutOf = async (stay) => { const r = rowOf(stay.id); await put(stay, { platformGrossAmount: r2(r.finalPrice + r.touristTaxTotal + 50), platformCommissionAmount: 90 }); };

for (const platform of [PLATFORM.reversed, PLATFORM.ownReversed]) {
  for (const withBrut of [true, false]) {
    test(`e2 (q4) — ${platform}${withBrut ? ' with a brut' : ''}: party lowered before the payout then restored, 2,40 → 4,80: the books follow the declaration`, async () => {
      const stay = fiche(NO_ACOMPTE, platform, { adults: 2 });
      if (withBrut) await brutOf(stay);
      await put(stay, { adults: 1 });
      pay(stay.id, S);
      await put(stay, { adults: 2 });
      if (Number(rowOf(stay.id).complementAmount) > 0) pay(stay.id, C);
      assert.equal(rowOf(stay.id).touristTaxTotal, 4.8);
      assert.equal(reportOf(stay.id).us, 4.8);
      assert.equal(taxBooked(stay.id), 4.8);
    });
  }
}

for (const platform of ['direct', PLATFORM.ownReversed]) {
  test(`e2 (q5/q7) — ${platform} percentage, 2 adults + 2 children paid, one child does not come: tax 15,00 → 20,04 is booked, no complement`, async () => {
    const stay = fiche(PCT, platform, { adults: 2, children: 2 });
    pay(stay.id, S);
    const june = entry(stay.id, 'balance');
    await put(stay, { children: 1 });
    assert.equal(rowOf(stay.id).touristTaxTotal, 20.04);
    assert.equal(r2(rowOf(stay.id).complementAmount), 0);
    assert.equal(reportOf(stay.id).us, 20.04);
    assert.equal(taxBooked(stay.id), 20.04);
    assert.deepEqual(entry(stay.id, 'balance'), june, 'June is byte-identical');
    await put(stay, { children: 0 });
    assert.equal(taxBooked(stay.id), reportOf(stay.id).us, '20,04 → 30');
  });
}

for (const platform of [PLATFORM.reversed, PLATFORM.ownReversed]) {
  test(`e2 (q6) — ${platform} percentage with a brut, 2a + 2c, a child removed after the payout: the complement collects its 5,20 and the rest of the rise is booked, Σ = the declaration`, async () => {
    const stay = fiche(PCT, platform, { adults: 2, children: 2 });
    await brutOf(stay);
    pay(stay.id, S);
    await put(stay, { children: 1 });
    pay(stay.id, C);
    await put(stay, {});
    assert.equal(reportOf(stay.id).us, rowOf(stay.id).touristTaxTotal);
    assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  });
}
