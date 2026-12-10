// specs/tourist-tax/platform-added-guests-tourist-tax.md rules 33, 34 and 35 (round 4 loop 2, 2026-12-10: tourist-tax-e8; completes rules 4 and 5) — a party that SHRANK in adults after
// the sale owes no « Complément de taxe de séjour »: the sold party's tax is the tax sold, and the cents a percentage unit rounds to when the head count moves are not a
// sale (3 adults → 2 on a reversing percentage stay with a brut asked 0,06 €). The child removed on a percentage property (rule 5, D12, 10,88 €) is unchanged.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PCT, preview, r2, reportOf,
} = require('../../../tests/touristTaxLoopFixture');
const {
  PLATFORM, S, C, fiche, put, pay, rowOf,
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

// Second pass — the figures read from the sold party are the tax SOLD, frozen on the base it was sold on, never the sold party recomputed on the live base.
for (const paid of [false, true]) {
  test(`e8 — remitting platform, brut 650, 3 adults sold (30,48), then 2 adults${paid ? ', solde paid' : ''}: the platform's part stays the tax sold`, async () => {
    const stay = fiche(PCT, PLATFORM.remitted, { adults: 3, platformGrossAmount: 650 });
    const sold = r2((await preview(stay)).touristTaxPlatformEstimate);
    assert.equal(sold, 30.48);
    if (paid) pay(stay.id, S);
    await put(stay, { adults: 2 });
    assert.equal(r2((await preview(stay, { adults: 2 })).touristTaxPlatformEstimate), sold, 'preview');
    assert.equal(reportOf(stay.id).platform, sold, 'report row');
  });
}

test('e8 — reversing platform, brut 650, 3 adults sold, unpaid, then 2 adults: the payout check expects the tax sold, as the paid twin does', async () => {
  const unpaid = fiche(PCT, PLATFORM.reversed, { adults: 3, platformGrossAmount: 650 });
  const soldBalance = r2(rowOf(unpaid.id).balanceAmount);
  await put(unpaid, { adults: 2 });
  const paidTwin = fiche(PCT, PLATFORM.reversed, { adults: 3, platformGrossAmount: 650 });
  pay(paidTwin.id, S);
  await put(paidTwin, { adults: 2 });
  assert.equal(r2(rowOf(unpaid.id).balanceAmount), r2(rowOf(paidTwin.id).balanceAmount));
  assert.equal(r2(rowOf(unpaid.id).balanceAmount), soldBalance, 'the Versement is the one of the sale: 30,48 reversed');
});

// Third pass (round 4 verifier, rule 34 of the same spec) — the solde marked paid AFTER the party shrank: the reopened fiche reads the same tax as the stored row
// (accounting-books rule 24): the frozen SOLD tax, never the live tax the payment captured.
const { NO_ACOMPTE } = require('./journalFixture');

for (const [label, propertyId] of [['percentage', PCT], ['per person', NO_ACOMPTE]]) {
  test(`e8 — reversing platform, brut 650, 3 adults → 2 while unpaid, THEN the solde marked paid (${label}): the preview equals the stored row`, async () => {
    const stay = fiche(propertyId, PLATFORM.reversed, { adults: 3, platformGrossAmount: 650 });
    await put(stay, { adults: 2 });
    const stored = rowOf(stay.id);
    pay(stay.id, S);
    const quote = await preview(stay);
    assert.equal(r2(quote.balanceAmount), r2(stored.balanceAmount), 'balance');
    assert.equal(r2(quote.finalPrice), r2(stored.finalPrice), 'final price');
  });
}

// Fourth pass (round 4, specs/tourist-tax/platform-added-guests-tourist-tax.md rule 36) — the party RESTORED to the sold one after the solde was paid on the shrunk party: the paid solde never
// moves (accounting-books rules 20 and 25), the platform's box stays the tax SOLD (4,80 / 30,48 / 7,20), and the gap to the captured contribs is the dated rise.
const { entry, entriesOf } = require('./journalFixture');

const tax4671Total = (id) => r2(entriesOf(id).reduce((sum, e) => sum
  + e.lines.filter((l) => String(l.compte) === '46710000').reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0), 0));

for (const [label, propertyId, sold, shrunk] of [['per person 2 → 1', NO_ACOMPTE, 2, 1], ['per person 3 → 2', NO_ACOMPTE, 3, 2], ['percentage 3 → 2', PCT, 3, 2]]) {
  for (const platform of [PLATFORM.reversed, PLATFORM.ownReversed]) {
    test(`e8 — ${platform}, brut 650, ${label} while unpaid, solde paid, then restored: the paid solde and its June entry do not move`, async () => {
      const stay = fiche(propertyId, platform, { adults: sold, platformGrossAmount: 650 });
      const soldBalance = r2(rowOf(stay.id).balanceAmount);
      await put(stay, { adults: shrunk });
      pay(stay.id, S);
      const june = entry(stay.id, 'balance');
      await put(stay, { adults: sold });
      assert.equal(r2(rowOf(stay.id).balanceAmount), soldBalance, 'stored balance = the paid amount');
      assert.equal(r2((await preview(stay)).balanceAmount), soldBalance, 'preview = stored');
      assert.deepEqual(entry(stay.id, 'balance'), june, 'June byte-identical');
      assert.equal(tax4671Total(stay.id), reportOf(stay.id).us, 'Σ 46710000 = declared');
    });
  }
}

// Rule 36, fifth pass — the party GROWS past the sold one after the solde was paid on a shrunk party (and after a restore): the paid solde and its June entry still do not move.
for (const [label, propertyId, sold, shrunk, grown] of [['per person 2 → 1 → 3', NO_ACOMPTE, 2, 1, 3], ['per person 3 → 2 → 4', NO_ACOMPTE, 3, 2, 4], ['percentage 3 → 2 → 4', PCT, 3, 2, 4]]) {
  for (const platform of [PLATFORM.reversed, PLATFORM.ownReversed]) {
    test(`e8 — ${platform}, brut 650, ${label}: shrunk while unpaid, solde paid, then grown past the sold party: the paid solde and its June entry do not move`, async () => {
      const stay = fiche(propertyId, platform, { adults: sold, platformGrossAmount: 650 });
      const soldBalance = r2(rowOf(stay.id).balanceAmount);
      await put(stay, { adults: shrunk });
      pay(stay.id, S);
      const june = entry(stay.id, 'balance');
      await put(stay, { adults: grown });
      assert.equal(r2(rowOf(stay.id).balanceAmount), soldBalance, 'stored balance = the paid amount (grown)');
      assert.equal(r2((await preview(stay)).balanceAmount), soldBalance, 'preview = stored (grown)');
      assert.deepEqual(entry(stay.id, 'balance'), june, 'June byte-identical (grown)');
      await put(stay, { adults: sold });
      await put(stay, { adults: grown });
      assert.equal(r2(rowOf(stay.id).balanceAmount), soldBalance, 'stored balance = the paid amount (grown after a restore)');
      assert.deepEqual(entry(stay.id, 'balance'), june, 'June byte-identical (grown after a restore)');
      // D-L2-12 — the arrival complement still to collect carries the added guests' tax and nets a fall; once it is collected the books equal the declaration.
      pay(stay.id, C);
      assert.deepEqual(entry(stay.id, 'balance'), june, 'June byte-identical (complement collected)');
      assert.equal(tax4671Total(stay.id), reportOf(stay.id).us, 'Σ 46710000 = declared once the complement is collected');
    });
  }
}
