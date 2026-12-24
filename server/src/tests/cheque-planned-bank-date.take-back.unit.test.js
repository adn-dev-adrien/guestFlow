// specs/payments/cheque-planned-bank-date.md rule 31 — a cheque not cashed yet, handed back on a cancelled stay or sale: nothing stays
// pending and the books hold nothing of it.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['accounting-export', 'sas'])) return;
const {
  db, TODAY, MONTH, planned, settlements, arrive, arrivingToday, row, entriesOf, download, forgetDownloads, reconcile,
} = require('./chequeSasExportFixture');
const { connect } = require('./chequePlannedBankDateFixture');
const service = require('../domains/payments/utils/paymentSettlementService');
const pendingCheques = require('../domains/finance/models/pendingChequesModel');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
const sales = require('../domains/payments/models/standaloneSalesModel');
const standaloneSale = require('../domains/payments/utils/standaloneSale');

const cancel = (id) => db.prepare("UPDATE reservations SET kind = 'cancelled', cancelledAt = datetime('now') WHERE id = ?").run(id);
const pendingOf = (id) => pendingCheques.pending(db).filter((c) => c.reservationId === id);
const bookedOf = (id) => entriesOf(MONTH).filter((e) => e.reservationId === id).reduce((sum, e) => sum + Number(e.encaissementTtc || 0), 0);
const takeAll = (id) => settlements.listFor(id).map((s) => service.takeBackCheque({ reservationId: id, settlementId: s.id }));
function cancelledByCheque(body = { arrivalPaymentCheque: { plannedBankDate: planned } }) {
  const id = arrivingToday();
  assert.equal(arrive(id, body).statusCode, 200);
  cancel(id);
  return id;
}

for (const [label, body] of [
  ['one cheque for the single payment', { arrivalPaymentCheque: { plannedBankDate: planned } }],
  ['one cheque per block', { arrivalPaymentSplit: true, stayPaymentCheque: { plannedBankDate: planned }, arrivalPaymentCheque: { plannedBankDate: planned } }],
]) {
  test(`cancelled stay, ${label} — handed back: nothing pending, nothing booked, nothing paid`, () => {
    connect(true);
    const id = cancelledByCheque(body);
    for (const out of takeAll(id)) assert.deepEqual(out, { ok: true });
    assert.deepEqual(settlements.listFor(id), []);
    assert.deepEqual(pendingOf(id), []);
    assert.deepEqual([row(id).balancePaid, row(id).complementPaid], [0, 0]);
    connect(false);
    assert.equal(bookedOf(id), 0);
  });
}

test('a matched or downloaded cheque is not taken back', () => {
  forgetDownloads();
  connect(true);
  const matched = cancelledByCheque();
  reconcile(matched, `settlement-${settlements.listFor(matched)[0].id}-cheque`);
  assert.equal(takeAll(matched)[0].status, 409);
  connect(false);
  const exported = cancelledByCheque({ arrivalPaymentCheque: { plannedBankDate: TODAY } });
  download();
  const [out] = takeAll(exported);
  assert.match(out.error, /remboursement/);
  assert.equal(settlements.listFor(exported).length, 1);
  connect(true);
});

test('a refund of the cheque money is removed first', () => {
  forgetDownloads();
  connect(true);
  const id = cancelledByCheque();
  db.prepare("INSERT INTO reservation_refunds (reservationId, refundDate, totalTtc, method) VALUES (?, ?, 604.8, 'transfer')").run(id, TODAY);
  const [out] = takeAll(id);
  assert.equal(out.status, 409);
  assert.match(out.error, /à supprimer d’abord/);
  db.prepare('DELETE FROM reservation_refunds WHERE reservationId = ?').run(id);
  assert.deepEqual(takeAll(id), [{ ok: true }]);
});

test('a stay still running keeps its cheque: the fiche corrects it', () => {
  const id = arrivingToday();
  arrive(id, { arrivalPaymentCheque: { plannedBankDate: planned } });
  assert.equal(takeAll(id)[0].status, 409);
});

test('cancelled sale — the cheque handed back leaves the payments and the pending list', () => {
  connect(true);
  const option = db.prepare("INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES ('Séance', 50, 'per_stay', 1, 'catering')").run().lastInsertRowid;
  sales.setExternalRate('catering', 20);
  const saleId = standaloneSale.sell({ lines: [{ articleRef: `option:${option}`, quantity: 1 }], customer: { email: 'client@exemple.fr' } }).document.document.id;
  const paid = standaloneSale.takePayment(saleId, { tenders: [{ method: 'cheque', amountCents: 5000, plannedBankDate: planned }], paidAt: TODAY });
  assert.ok(paid.paymentId, JSON.stringify(paid));
  const [payment] = standaloneSale.paymentsOf(saleId);
  assert.equal(standaloneSale.takeBackCheque(saleId, payment.id).status, 409);
  assert.equal(standaloneSale.cancel(saleId).status, 200);
  const res = standaloneSale.takeBackCheque(saleId, payment.id);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(standaloneSale.paymentsOf(saleId), []);
  assert.deepEqual(pendingCheques.pending(db).filter((c) => c.saleId === saleId), []);
  assert.deepEqual(sales.obligationsOf(saleId).filter((o) => o.status === 'open'), []);
});

test('the fiche of a cancelled stay offers « Chèque rendu » on a cheque not cashed yet, and on no other', () => {
  connect(true);
  const id = arrivingToday();
  arrive(id, { arrivalPaymentCheque: { plannedBankDate: planned } });
  const offered = () => buildLedger({
    row: db.prepare('SELECT * FROM reservations WHERE id = ?').get(id), settlements: pendingCheques.withBankDays(db, settlements.listFor(id)), today: TODAY,
  }).rows.flatMap((r) => (r.split ? r.split.settlements : [])).filter((s) => s.takeBack).length;
  assert.equal(offered(), 0);
  cancel(id);
  assert.equal(offered(), 1);
});
