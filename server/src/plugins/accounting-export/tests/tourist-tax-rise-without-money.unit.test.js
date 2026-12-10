// specs/accounting/accounting-books-the-money-collected.md rule 21 (loop 2 round 4, owner decision, 2026-12-10: tourist-tax-e1; completes rules 19 and 20) — a tourist tax
// that RISES after it was collected, with no entry to come carrying the rise (the price fell by more, so nothing is collected), is settled the day of the change by a
// dated zero-money entry: credit 46710000, debit the revenue the tax was wrongly counted in. The mirror of the fall of D-L2-12: same table, same idempotence, never in an
// exported month. Σ 46710000 = the tax the report declares on every shape.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PCT, reportOf, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, PLATFORM, S, C, TODAY, fiche, put, pay, rowOf, entriesOf, db, free, refund, register,
} = require('./journalFixture');

const TAX = '46710000';
const taxBooked = (id) => r2(entriesOf(id).reduce((sum, e) => sum + e.lines.filter((l) => l.compte === TAX)
  .reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0), 0));
const balanced = (id) => entriesOf(id).every((e) => e.balanced);
const falls = (id) => db.prepare('SELECT entryDate, amountCents FROM tourist_tax_fall_entries WHERE reservationId = ? ORDER BY id').all(id).map((r) => ({ ...r }));

async function scenario({ property, platform, party, change, brut }) {
  const stay = fiche(property, platform, { ...party, ...(brut ? { platformGrossAmount: brut } : {}) });
  pay(stay.id, S);
  await put(stay, change);
  if (Number(rowOf(stay.id).complementAmount) > 0 && !rowOf(stay.id).complementPaid) pay(stay.id, C);
  return stay;
}

for (const [label, args, declared] of [
  ['direct percentage 2a+1c → 2a: 20,04 → 30', { property: PCT, platform: 'direct', party: { adults: 2, children: 1 }, change: { children: 0 } }, 30],
  ['direct percentage 3a+1c → 2a: 22,50 → 30', { property: PCT, platform: 'direct', party: { adults: 3, children: 1 }, change: { adults: 2, children: 0 } }, 30],
  ['direct per person, a 30 € line cancelled with a party change: 4,80 → 7,20', {
    property: NO_ACOMPTE, platform: 'direct', party: { adults: 2, children: 1, customOptions: [free(30, 'Panier')] }, change: { adults: 3, children: 0, customOptions: [] },
  }, 7.2],
  ['reversing percentage with a brut 3a → 2a: 30,54 → 32,52', { property: PCT, platform: PLATFORM.reversed, party: { adults: 3 }, change: { adults: 2 }, brut: 650 }, 32.52],
  ['reversing percentage with a brut 2a+1c → 2a: 31,20 → 32,52', {
    property: PCT, platform: PLATFORM.reversed, party: { adults: 2, children: 1 }, change: { children: 0 }, brut: 650,
  }, 32.52],
  ['counts-as-direct percentage with a brut 3a → 2a', { property: PCT, platform: PLATFORM.ownReversed, party: { adults: 3 }, change: { adults: 2 }, brut: 650 }, 32.52],
]) {
  test(`e1 — ${label}: the books follow the declaration`, async () => {
    const stay = await scenario(args);
    assert.equal(rowOf(stay.id).touristTaxTotal, declared);
    assert.equal(reportOf(stay.id).us, declared);
    assert.equal(taxBooked(stay.id), declared, 'Σ 46710000 = the tax declared');
    assert.ok(balanced(stay.id));
  });
}

test('e1 — the rise is a dated zero-money entry, written once: re-saves and a re-read add nothing', async () => {
  const stay = fiche(PCT, 'direct', { adults: 2, children: 1 });
  pay(stay.id, S);
  await put(stay, { children: 0 });
  assert.deepEqual(falls(stay.id), [{ entryDate: TODAY, amountCents: -996 }]);
  await put(stay, { children: 0, notes: 'again' });
  await put(stay, { children: 0, notes: 'and again' });
  assert.equal(falls(stay.id).length, 1);
  const entry = entriesOf(stay.id).find((e) => e.kind === 'taxFall');
  assert.ok(entry && entry.balanced);
  assert.equal(entry.paidDate, TODAY);
  assert.deepEqual(entry.lines.filter((l) => l.compte === TAX).map((l) => [l.debit, l.credit]), [[null, 9.96]], 'credit 46710000');
  assert.equal(entry.lines.filter((l) => String(l.compte).startsWith('C')).length, 0, 'no money: no client line');
});

test('e1 — the trop-perçu given back afterwards changes nothing to the tax account: still the declared 30', async () => {
  const stay = fiche(PCT, 'direct', { adults: 2, children: 1 });
  pay(stay.id, S);
  await put(stay, { children: 0 });
  const overpaid = register(stay.id).refundableLines.filter((l) => !/axe/i.test(l.label) && l.refundableTtc > 0);
  const res = refund(stay.id, overpaid.map((l) => ({ key: l.key, amountTtc: Math.min(l.refundableTtc, 30.04) })).slice(0, 1));
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(taxBooked(stay.id), 30);
  assert.equal(reportOf(stay.id).us, 30);
  assert.ok(balanced(stay.id));
  assert.equal(falls(stay.id).length, 1);
});

test('e1 — a rise a complement still to collect carries is not settled early', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 2 });
  pay(stay.id, S);
  await put(stay, { adults: 3 });
  assert.ok(Number(rowOf(stay.id).complementAmount) > 0 && !rowOf(stay.id).complementPaid);
  assert.deepEqual(falls(stay.id), [], 'the complement will book the rise');
  pay(stay.id, C);
  assert.deepEqual(falls(stay.id), []);
  assert.equal(taxBooked(stay.id), 7.2);
});

test('e1 — nothing is settled while the solde is unpaid: the solde itself will collect the new tax', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 2 });
  await put(stay, { adults: 3 });
  assert.deepEqual(falls(stay.id), []);
  assert.equal(taxBooked(stay.id), 0);
});
