// specs/payments/cheque-planned-bank-date.md rules 6, 10 — a SAS opened again says « Chèque » and changes nothing until the operator does.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, NO_ACOMPTE, TODAY, forced, fiche,
} = require('../../../tests/moneyLedgerFixture');
require('../../sdk/registry').configure({ isActive: () => true, allows: () => true });
const sas = require('../controller');
const settlements = require('../../../domains/payments/models/paymentSettlementsModel');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');

db.exec(`
  CREATE TABLE IF NOT EXISTS bank_transactions (id TEXT PRIMARY KEY, settledAt TEXT);
  CREATE TABLE IF NOT EXISTS bank_reconciliation_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, transactionId TEXT NOT NULL, reservationId INTEGER NOT NULL, ledgerKey TEXT NOT NULL,
    amountCents INTEGER NOT NULL DEFAULT 0);
`);

const ADMIN = { id: 1, role: 'admin' };
const answer = (handler, id, { body = {}, query = {}, user = ADMIN } = {}) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  handler({ params: { id: String(id) }, body, query, user }, res);
  return res;
};
const arrive = (id, body) => answer(sas.commitArrival, id, { body });
const depart = (id, body) => answer(sas.commitDeparture, id, { body });
const opened = (id, mode) => answer(sas.getSas, id, { query: { mode } }).body;
const row = (id) => db.prepare(`SELECT balancePaid, balancePaidCash, complementPaid, complementPaidCash, complementDeferredToCheckout,
  endOfStayComplementPaid, endOfStayComplementPaidCash, arrivalPaymentGroup FROM reservations WHERE id = ?`).get(id);
const stored = (id) => settlements.listFor(id).map((s) => [s.id, s.targetKind, s.targetKey, s.paidDate, s.tenders.map((t) => [t.method, t.amountCents, t.plannedBankDate])]);
const planned = addDaysToIsoDate(TODAY, 20);

// A stay arriving today with its solde due and 30,00 € of arrival complement.
function arrivingToday() {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(30)] });
  db.prepare("UPDATE reservations SET startDate = ?, endDate = date(?, '+2 day') WHERE id = ?").run(TODAY, TODAY, stay.id);
  return stay.id;
}
// Its check-in settled by cheque: one for the single payment, or one per block.
function arrivedByCheque({ separately = false } = {}) {
  const id = arrivingToday();
  const res = arrive(id, separately
    ? { arrivalPaymentSplit: true, stayPaymentCheque: { plannedBankDate: planned }, arrivalPaymentCheque: { plannedBankDate: planned } }
    : { arrivalPaymentCheque: { plannedBankDate: planned } });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return id;
}
// What the reopened dialog sends when the operator changes nothing: the served cheques.
const unchanged = (id, mode = 'arrival') => {
  const { cheques } = opened(id, mode);
  return {
    ...(cheques.stay ? { stayPaymentCheque: { plannedBankDate: cheques.stay.plannedBankDate } } : {}),
    ...(cheques.arrival ? { arrivalPaymentCheque: { plannedBankDate: cheques.arrival.plannedBankDate } } : {}),
    ...(cheques.departure ? { complementsCheque: { plannedBankDate: cheques.departure.plannedBankDate } } : {}),
    arrivalPaymentSplit: false,
  };
};
// What the reopened dialog sends for a method picked on both blocks (they are drawn separately once paid).
const both = (mode) => ({
  arrivalPaymentMode: mode, complementSettled: mode === 'card' || mode === 'cash', complementPaidCash: mode === 'cash',
  stayPaid: mode === 'card' || mode === 'cash', stayPaidCash: mode === 'cash', arrivalPaymentSplit: false,
});
// Days later: the planned day is past.
const agePlanned = (id, day) => db.prepare('UPDATE payment_tenders SET plannedBankDate = ? WHERE settlementId IN (SELECT id FROM payment_settlements WHERE reservationId = ?)').run(day, id);
const credit = (id) => {
  const [s] = settlements.listFor(id);
  db.prepare('INSERT INTO bank_transactions (id, settledAt) VALUES (?, ?)').run(`tx-${s.id}`, `${TODAY}T08:00:00.000Z`);
  db.prepare('INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents) VALUES (?, ?, ?, ?)')
    .run(`tx-${s.id}`, id, `settlement-${s.id}-cheque`, s.tenders[0].amountCents);
};

test('the reopened check-in serves the cheque of each block', () => {
  const single = arrivedByCheque();
  assert.deepEqual(opened(single, 'arrival').cheques, { stay: { plannedBankDate: planned }, arrival: { plannedBankDate: planned }, departure: null });
  const separate = arrivedByCheque({ separately: true });
  assert.deepEqual(opened(separate, 'arrival').cheques, { stay: { plannedBankDate: planned }, arrival: { plannedBankDate: planned }, departure: null });
  const byCard = arrivingToday();
  arrive(byCard, { arrivalPaymentMode: 'card', complementSettled: true });
  assert.deepEqual(opened(byCard, 'arrival').cheques, { stay: null, arrival: null, departure: null });
});

test('committing again unchanged, once the planned day is past, changes nothing', () => {
  for (const separately of [false, true]) {
    const id = arrivedByCheque({ separately });
    const past = addDaysToIsoDate(TODAY, -3);
    agePlanned(id, past);
    const before = [stored(id), row(id)];
    const res = arrive(id, unchanged(id));
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.warning, null);
    assert.deepEqual([stored(id), row(id)], before);
  }
});

test('committing again unchanged after the bank credited the cheque changes nothing', () => {
  const id = arrivedByCheque();
  credit(id);
  const before = [stored(id), row(id)];
  assert.equal(arrive(id, unchanged(id)).statusCode, 200);
  assert.deepEqual([stored(id), row(id)], before);
});

test('a credited cheque cannot become a card, cash or a later payment', () => {
  for (const change of [both('card'), both('cash'), both('defer')]) {
    const id = arrivedByCheque();
    credit(id);
    const before = [stored(id), row(id)];
    const res = arrive(id, change);
    assert.equal(res.statusCode, 409, `${change.arrivalPaymentMode}: ${JSON.stringify(res.body)}`);
    assert.deepEqual([stored(id), row(id)], before);
  }
});

test('cheque changed to CB, cash or later on reopen: no settlement is left behind', () => {
  const card = arrivedByCheque();
  assert.equal(arrive(card, both('card')).statusCode, 200);
  assert.deepEqual(stored(card), []);
  assert.deepEqual([row(card).balancePaid, row(card).complementPaid, row(card).complementPaidCash], [1, 1, 0]);
  const cash = arrivedByCheque();
  const inCash = arrive(cash, both('cash'));
  assert.equal(inCash.statusCode, 200, JSON.stringify(inCash.body));
  assert.deepEqual(stored(cash), []);
  assert.deepEqual([row(cash).balancePaidCash, row(cash).complementPaidCash], [1, 1]);
  const later = arrivedByCheque();
  assert.equal(arrive(later, both('defer')).statusCode, 200);
  assert.deepEqual(stored(later), []);
  assert.deepEqual([row(later).balancePaid, row(later).complementPaid], [0, 0]);
});

test('one block changed to CB: its cheque goes, the other block\'s stays; a shared cheque is changed whole', () => {
  const separate = arrivedByCheque({ separately: true });
  const res = arrive(separate, { arrivalPaymentSplit: true, stayPaymentCheque: { plannedBankDate: planned }, complementSettled: true });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(stored(separate).map((s) => [s[2], s[4][0][0]]), [['balance', 'cheque']]);
  const shared = arrivedByCheque();
  const before = [stored(shared), row(shared)];
  const refused = arrive(shared, { arrivalPaymentSplit: true, stayPaymentCheque: { plannedBankDate: planned }, complementSettled: true });
  assert.equal(refused.statusCode, 409, JSON.stringify(refused.body));
  assert.deepEqual([stored(shared), row(shared)], before);
});

test('a block first said « CB » and then « Chèque » records the cheque', () => {
  const id = arrivingToday();
  assert.equal(arrive(id, { arrivalPaymentMode: 'card', complementSettled: true }).statusCode, 200);
  assert.deepEqual(stored(id), []);
  const res = arrive(id, { stayPaymentCheque: { plannedBankDate: planned }, arrivalPaymentCheque: { plannedBankDate: planned }, arrivalPaymentSplit: false });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.warning, null);
  assert.deepEqual(stored(id).map((s) => [s[2], s[4][0][0]]).sort(), [['balance', 'cheque'], ['complement', 'cheque']]);
});

test('the check-out paid by cheque: served on reopen, unchanged by a new commit, removed when changed to CB', () => {
  const id = arrivingToday();
  assert.equal(arrive(id, { arrivalPaymentMode: 'defer' }).statusCode, 200);
  assert.equal(depart(id, { complementsCheque: { plannedBankDate: planned } }).statusCode, 200);
  assert.deepEqual(opened(id, 'departure').cheques.departure, { plannedBankDate: planned });
  const past = addDaysToIsoDate(TODAY, -3);
  agePlanned(id, past);
  const before = [stored(id), row(id)];
  const again = depart(id, unchanged(id, 'departure'));
  assert.equal(again.statusCode, 200, JSON.stringify(again.body));
  assert.deepEqual([stored(id), row(id)], before);
  const changed = depart(id, { complementsSettled: true, complementsPaidCash: false });
  assert.equal(changed.statusCode, 200, JSON.stringify(changed.body));
  assert.deepEqual(stored(id), []);
});

test('a refused planned date names the block it belongs to', () => {
  const id = arrivingToday();
  const early = addDaysToIsoDate(TODAY, -1);
  const res = arrive(id, { arrivalPaymentSplit: true, stayPaymentCheque: { plannedBankDate: planned }, arrivalPaymentCheque: { plannedBankDate: early } });
  assert.deepEqual([res.statusCode, res.body.field, res.body.block], [400, 'plannedBankDate', 'arrivalPaymentCheque']);
  const stay = arrive(id, { arrivalPaymentSplit: true, stayPaymentCheque: { plannedBankDate: early }, arrivalPaymentCheque: { plannedBankDate: planned } });
  assert.equal(stay.body.block, 'stayPaymentCheque');
});

test('one cheque is written « Chèque » in the history and on the fiche, a card « CB »', () => {
  const words = (id) => db.prepare('SELECT changedFields FROM reservation_history WHERE reservationId = ? ORDER BY id').all(id).map((r) => r.changedFields).join(' ');
  const { buildArrivalPaymentView } = require('../../../domains/reservations/controllers/reservationsArrivalPaymentController');
  const reservationsModel = require('../../../domains/reservations/models/reservationsModel');
  const means = (id) => buildArrivalPaymentView(reservationsModel.getByIdWithDetails(id)).means;
  const cheque = arrivedByCheque();
  assert.match(words(cheque), /— Chèque le /);
  assert.doesNotMatch(words(cheque), /CB|plusieurs moyens/i);
  assert.equal(means(cheque), 'Chèque');
  const card = arrivingToday();
  arrive(card, { arrivalPaymentMode: 'card', complementSettled: true });
  assert.match(words(card), /— CB le /);
  assert.equal(means(card), 'CB');
  // A group stored before the means was kept cannot say which of the two it was.
  const { arrivalPaymentGroup } = row(card);
  const { means: _dropped, ...old } = JSON.parse(arrivalPaymentGroup);
  db.prepare('UPDATE reservations SET arrivalPaymentGroup = ? WHERE id = ?').run(JSON.stringify(old), card);
  assert.equal(means(card), 'CB / Chèque');
});

test('the stay by cheque with the complement left for later: committed again on its own, nothing changes', () => {
  const id = arrivingToday();
  const body = { arrivalPaymentSplit: true, stayPaymentCheque: { plannedBankDate: planned }, arrivalPaymentMode: 'defer', complementSettled: false };
  assert.equal(arrive(id, body).statusCode, 200);
  const before = [stored(id), row(id)];
  const again = arrive(id, body);
  assert.equal(again.statusCode, 200, JSON.stringify(again.body));
  assert.deepEqual([stored(id), row(id)], before);
});
