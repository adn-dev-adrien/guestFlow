// specs/accounting/accounting-books-the-money-collected.md rule 19 (owner decision D-L2-12, loop 2 round 3 pass 4, 2026-12-10) — the zero-money
// entry of a fallen tourist tax is written by every gesture that can change what carries it (a save, a payment mark or unmark, a refund), whatever
// moved: the tax or the entry that carried the fall. A plan's paid installments hold their frozen tax. An entry already collected never moves: the
// end-of-stay complement is not netted live, the fall is a dated entry of its own, a month already exported stays byte-identical.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { reportOf, r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, S, C, TODAY, fiche, put, pay, rowOf, entriesOf, forced, db, mark, storedEndOfStayPaid, respond, ADMIN,
} = require('./journalFixture');
const IC = require('../../../domains/payments/controllers/installmentsController');
const { create: createAccountingModel } = require('../accountingModel');
const { create: createAccountingController } = require('../controller');

const TAX = '46710000';
const taxBooked = (id) => r2(entriesOf(id).reduce((sum, e) => sum + e.lines.filter((l) => l.compte === TAX)
  .reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0), 0));
const falls = (id) => db.prepare('SELECT entryDate, amountCents FROM tourist_tax_fall_entries WHERE reservationId = ? ORDER BY id').all(id).map((r) => ({ ...r }));

function csvOf(year, monthNumber) {
  let sent = '';
  const res = { setHeader() {}, status() { return res; }, send(body) { sent = Buffer.from(body).toString('latin1'); return res; } };
  createAccountingController(createAccountingModel(db)).salesCsv({ query: { year, month: monthNumber } }, res);
  return sent;
}

test('v1a — the forced line that carried the fall is removed: the fall is settled the day of the save', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2, customOptions: [forced(50)] });
  assert.deepEqual(falls(stay.id), [], 'the complement still to collect carries it');
  await put(stay, { customOptions: [] });
  assert.equal(rowOf(stay.id).complementAmount || 0, 0);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.equal(taxBooked(stay.id), 4.8);
  assert.deepEqual(falls(stay.id), [{ entryDate: TODAY, amountCents: 240 }]);
});

test('v1b — the complement that carried the fall is collected in the caisse interne: it is off the books, the fall is settled', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2, customOptions: [forced(50)] });
  pay(stay.id, { ...C, complementPaidCash: true });
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.equal(taxBooked(stay.id), 4.8);
  assert.deepEqual(falls(stay.id), [{ entryDate: TODAY, amountCents: 240 }]);
});

test('v1c — the complement that carried the fall is collected then unmarked, then marked in the caisse: the entry follows each gesture', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { adults: 2, customOptions: [forced(50)] });
  pay(stay.id, C);
  assert.equal(taxBooked(stay.id), 4.8);
  mark(stay.id, { complementPaid: false });
  assert.equal(taxBooked(stay.id), r2(reportOf(stay.id).us + 2.4), 'the complement is not collected: it carries the fall again');
  pay(stay.id, { ...C, complementPaidCash: true });
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
});

test('v2 — a stay on an installment plan, both installments paid, 3 → 2 adults: the fall is settled', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  let res = respond();
  await IC.put({ params: { id: stay.id }, body: { count: 2 }, user: ADMIN }, res);
  assert.equal(res.statusCode, 200);
  for (const row of db.prepare('SELECT id FROM reservation_installments WHERE reservationId = ?').all(stay.id)) {
    res = respond();
    await IC.markPaid({ params: { id: stay.id, installmentId: row.id }, body: { method: 'transfer', paidDate: TODAY }, user: ADMIN }, res);
    assert.equal(res.statusCode, 200);
  }
  assert.equal(taxBooked(stay.id), 7.2);
  await put(stay, { adults: 2 });
  assert.equal(taxBooked(stay.id), 4.8);
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.deepEqual(falls(stay.id), [{ entryDate: TODAY, amountCents: 240 }]);
});

test('v3 — an end-of-stay complement already collected is never netted: a later fall is a dated entry, the month it was collected in is byte-identical', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 3 });
  pay(stay.id, S);
  await put(stay, { customOptions: [forced(50)] });
  pay(stay.id, C);
  db.prepare('UPDATE reservations SET endOfStayComplementAmount = 20 WHERE id = ?').run(stay.id);
  // date-literal-ok: a month already exported, before every date the fixture's clock can read
  storedEndOfStayPaid(stay.id, { date: '2026-11-15' });
  const november = csvOf(2026, 11);
  await put(stay, { adults: 2 });
  assert.equal(csvOf(2026, 11), november, 'the exported month does not move');
  assert.equal(taxBooked(stay.id), reportOf(stay.id).us);
  assert.deepEqual(falls(stay.id), [{ entryDate: TODAY, amountCents: 240 }]);
});
