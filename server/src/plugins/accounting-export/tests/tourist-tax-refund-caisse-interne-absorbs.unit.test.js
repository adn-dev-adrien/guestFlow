// specs/payments/reservation-refunds.md rule 55 (amended 2026-12-10, round 4 loop 2: tourist-tax-e5) and
// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 17 — a « Taxe de séjour » refund first gives back the over-collection of the stay
// WHATEVER the method (one definition of the refunded tax for the declaration): made in the caisse interne it absorbs it like a transfer does, frees no
// night, and settles no second fall; its book entries still follow the book scope (the caisse interne is off the books).
process.env.TZ = 'Europe/Paris'; // the zone the server declares at boot (shared/serverTimezone.js): the day these tests read is Paris's
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { reportOf, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, S, fiche, put, pay, entriesOf, db, register, refund,
} = require('./journalFixture');

const TAX = '46710000';
const taxBooked = (id) => r2(entriesOf(id).reduce((sum, e) => sum + e.lines.filter((l) => l.compte === TAX)
  .reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0), 0));
const falls = (id) => db.prepare('SELECT amountCents FROM tourist_tax_fall_entries WHERE reservationId = ? ORDER BY id').all(id).map((r) => r.amountCents);
const absorbed = (id) => db.prepare(`SELECT rl.taxAbsorbedCents AS a FROM reservation_refund_lines rl JOIN reservation_refunds rf ON rf.id = rl.refundId
  WHERE rf.reservationId = ? AND rl.lineKey = 'touristTax' ORDER BY rl.id`).all(id).map((r) => r.a);
const taxLine = (id) => register(id).refundableLines.find((l) => /axe/i.test(l.label));

for (const method of ['transfer', 'internal']) {
  test(`e5 — 3 → 2 adults after the solde, 2,40 of tax given back by ${method}: absorbed, declared 4,80, one fall only`, async () => {
    const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
    pay(stay.id, S);
    await put(stay, { adults: 2 });
    assert.deepEqual(falls(stay.id), [240]);
    const res = refund(stay.id, [{ key: taxLine(stay.id).key, amountTtc: 2.4 }], method);
    assert.equal(res.statusCode, 201);
    assert.deepEqual(absorbed(stay.id), [240], 'the whole line gave back the over-collection');
    assert.equal(reportOf(stay.id).us, 4.8, 'no night freed: 2 adults × 2 nights');
    assert.equal(taxBooked(stay.id), 4.8);
    assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
    assert.ok(entriesOf(stay.id).every((e) => e.balanced));
  });
}

test('e5 — the caisse interne refund writes no second zero-money entry and re-reading changes nothing', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  refund(stay.id, [{ key: taxLine(stay.id).key, amountTtc: 2.4 }], 'internal');
  await put(stay, { adults: 2, notes: 'again' });
  assert.deepEqual(falls(stay.id), [240]);
});

test('e5 — a second caisse interne refund of the same tax line finds no over-collection left: it frees the night', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2 });
  refund(stay.id, [{ key: taxLine(stay.id).key, amountTtc: 2.4 }], 'internal');
  const second = refund(stay.id, [{ key: taxLine(stay.id).key, amountTtc: 2.4 }], 'internal');
  assert.equal(second.statusCode, 201);
  assert.deepEqual(absorbed(stay.id), [240, 0]);
  assert.equal(reportOf(stay.id).us, 2.4, 'the second refund is a real one: a night is freed');
});

// Second pass — the over-collection is read in the commune scope on both sides: a solde paid (wholly or partly) in the caisse interne still absorbs it.
const dueCents = (id) => Math.round(Number(db.prepare('SELECT balanceAmount FROM reservations WHERE id = ?').get(id).balanceAmount) * 100);
const paidWith = (id, tendersOf) => {
  const due = dueCents(id);
  pay(id, { balancePaid: true, balancePaidDate: new Date().toISOString().slice(0, 10), expectedAmountCents: due, tenders: tendersOf(due) });
};

test('e5 — solde wholly in the caisse interne, 3 → 2 adults, 2,40 given back in the caisse interne: absorbed, declared 4,80, one fall only', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  paidWith(stay.id, (due) => [{ method: 'cash', amountCents: due, internal: true }]);
  await put(stay, { adults: 2 });
  const before = falls(stay.id).length;
  assert.equal(refund(stay.id, [{ key: taxLine(stay.id).key, amountTtc: 2.4 }], 'internal').statusCode, 201);
  assert.deepEqual(absorbed(stay.id), [240]);
  assert.equal(reportOf(stay.id).us, 4.8);
  assert.equal(falls(stay.id).length, before);
});

test('e5 — 4 → 2 adults, solde split 600 € caisse interne + card, 4,80 given back in the caisse interne: absorbed whole, one fall only', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 4 });
  paidWith(stay.id, (due) => [{ method: 'cash', amountCents: 60000, internal: true }, { method: 'card', amountCents: due - 60000 }]);
  await put(stay, { adults: 2 });
  const before = falls(stay.id).length;
  assert.equal(refund(stay.id, [{ key: taxLine(stay.id).key, amountTtc: 4.8 }], 'internal').statusCode, 201);
  assert.deepEqual(absorbed(stay.id), [480]);
  assert.equal(reportOf(stay.id).us, 4.8);
  assert.equal(falls(stay.id).length, before, 'the refund writes no further fall');
});
