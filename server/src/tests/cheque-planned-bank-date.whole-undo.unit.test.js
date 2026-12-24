// specs/payments/cheque-planned-bank-date.md rule 31, mixed-method-payments.md rule 51 — one cheque over the stay and its complement is
// undone from any of its rows, whole: the action says so and the gesture it names leaves nothing paid nor pending.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['accounting-export', 'sas'])) return;
const { db, TODAY, planned, settlements, arrive, arrivingToday, row } = require('./chequeSasExportFixture');
const { connect } = require('./chequePlannedBankDateFixture');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
const pendingCheques = require('../domains/finance/models/pendingChequesModel');
const { settleArrivalPayment } = require('../domains/reservations/controllers/reservationsArrivalPaymentController');

const undoActions = (id) => buildLedger({ row: db.prepare('SELECT * FROM reservations WHERE id = ?').get(id), settlements: settlements.listFor(id), today: TODAY }).rows
  .filter((r) => r.action && r.action.kind === 'undo' && ['balance', 'complement'].includes(r.key)).map((r) => r.action);

test('one cheque over two rows: both « Annuler » take the whole payment back; one cheque per row: each its own', () => {
  connect(true);
  const id = arrivingToday();
  assert.equal(arrive(id, { arrivalPaymentCheque: { plannedBankDate: planned } }).statusCode, 200);
  const actions = undoActions(id);
  assert.deepEqual(actions.map((a) => a.wholePayment), [true, true]);
  assert.match(actions[0].confirm, /en tout \?/);
  let status = 200;
  settleArrivalPayment({ params: { id: String(id) }, body: { mode: 'undo' }, user: { role: 'admin' } }, {
    status(code) { status = code; return this; }, json() { return this; },
  });
  assert.equal(status, 200);
  assert.deepEqual([row(id).balancePaid, row(id).complementPaid], [0, 0]);
  assert.deepEqual(settlements.listFor(id), []);
  assert.deepEqual(pendingCheques.pending(db).filter((c) => c.reservationId === id), []);

  const apart = arrivingToday();
  arrive(apart, { arrivalPaymentSplit: true, stayPaymentCheque: { plannedBankDate: planned }, arrivalPaymentCheque: { plannedBankDate: planned } });
  assert.deepEqual(undoActions(apart).map((a) => a.wholePayment), [undefined, undefined]);
});

const { fiche, forced, mark, WITH_ACOMPTE } = require('./moneyLedgerFixture');
const { depart } = require('./chequeSasExportFixture');
const actionsOf = (id, keys) => buildLedger({ row: db.prepare('SELECT * FROM reservations WHERE id = ?').get(id), settlements: settlements.listFor(id), today: TODAY }).rows
  .filter((r) => r.action && r.action.kind === 'undo' && keys.includes(r.key)).map((r) => r.action);

test('one cheque over the acompte and the solde, settled apart from the complement: any row clears both', () => {
  const stay = fiche(WITH_ACOMPTE, 'direct', { customOptions: [forced(30)] });
  db.prepare("UPDATE reservations SET startDate = ?, endDate = date(?, '+2 day') WHERE id = ?").run(TODAY, TODAY, stay.id);
  assert.equal(arrive(stay.id, { arrivalPaymentSplit: true, stayPaymentCheque: { plannedBankDate: planned }, complementSettled: false }).statusCode, 200);
  assert.equal(settlements.listFor(stay.id).length, 1);
  const actions = actionsOf(stay.id, ['deposit', 'balance']);
  assert.deepEqual(actions.map((a) => a.unpay), [{ depositPaid: false, balancePaid: false }, { depositPaid: false, balancePaid: false }]);
  const res = mark(stay.id, actions[0].unpay);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(settlements.listFor(stay.id), []);
});

test('one cheque at the check-out over the pending arrival complement and the end of stay is undone from the fiche', () => {
  const id = arrivingToday();
  assert.equal(arrive(id, { arrivalPaymentSplit: true, stayPaid: true, complementSettled: false, complementPending: true }).statusCode, 200);
  db.prepare("UPDATE reservations SET startDate = date(?, '-2 day'), endDate = ? WHERE id = ?").run(TODAY, TODAY, id);
  assert.equal(depart(id, { cleaningCharged: true, complementsCheque: { plannedBankDate: planned } }).statusCode, 200);
  const [settlement] = settlements.listFor(id);
  assert.deepEqual(settlement.parts.map((p) => p.kind).sort(), ['complement', 'endOfStayComplement']);
  const actions = actionsOf(id, ['complement', 'endOfStayComplement', 'checkoutComplement']);
  assert.ok(actions.length > 0);
  for (const action of actions) assert.deepEqual(action.unpay, { complementPaid: false, endOfStayComplementPaid: false });
  const res = mark(id, actions[0].unpay);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual([settlements.listFor(id), row(id).complementPaid, row(id).endOfStayComplementPaid], [[], 0, 0]);
});

test('a cheque replacing the stay part of a single CB payment is undone apart from the complement, and the other way round', () => {
  const settled = () => {
    const stay = fiche(WITH_ACOMPTE, 'direct', { customOptions: [forced(30)] });
    db.prepare("UPDATE reservations SET startDate = ?, endDate = date(?, '+2 day') WHERE id = ?").run(TODAY, TODAY, stay.id);
    assert.equal(arrive(stay.id, { arrivalPaymentMode: 'card' }).statusCode, 200);
    const res = arrive(stay.id, { arrivalPaymentSplit: true, stayPaymentCheque: { plannedBankDate: planned }, complementSettled: true });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return stay.id;
  };
  const id = settled();
  const [action] = actionsOf(id, ['balance']);
  assert.deepEqual(action.unpay, { depositPaid: false, balancePaid: false });
  assert.equal(mark(id, action.unpay).statusCode, 200);
  assert.deepEqual([row(id).balancePaid, row(id).complementPaid, settlements.listFor(id).length], [0, 1, 0]);

  const other = settled();
  const before = settlements.listFor(other);
  assert.equal(mark(other, { complementPaid: false }).statusCode, 200);
  assert.deepEqual([row(other).balancePaid, row(other).complementPaid], [1, 0]);
  assert.deepEqual(settlements.listFor(other), before);
  assert.equal(pendingCheques.pending(db).filter((c) => c.reservationId === other).length, 1);
});

test('a cheque replacing the stay part of a single CB payment dissolves it: the bank expects the CB complement and the cheque, no « Paiement unique »', () => {
  const { receiptsOfReservation } = require('../plugins/online-payment/reconciliation/expectedReceipts');
  const { parseGroup } = require('../domains/pricing/utils/arrivalPaymentGroup');
  const stay = fiche(WITH_ACOMPTE, 'direct', { customOptions: [forced(30)] });
  db.prepare("UPDATE reservations SET startDate = ?, endDate = date(?, '+2 day') WHERE id = ?").run(TODAY, TODAY, stay.id);
  assert.equal(arrive(stay.id, { arrivalPaymentMode: 'card' }).statusCode, 200);
  assert.equal(arrive(stay.id, { arrivalPaymentSplit: true, stayPaymentCheque: { plannedBankDate: planned }, complementSettled: true }).statusCode, 200);
  const full = db.prepare('SELECT * FROM reservations WHERE id = ?').get(stay.id);
  assert.equal(full.arrivalPaymentGroup, null);
  const receipts = receiptsOfReservation(full, {
    buildLedger, parseGroup, links: [], today: TODAY, settlements: settlements.listFor(stay.id),
  });
  assert.equal(receipts.some((r) => r.ledgerKey === 'group'), false);
  const expectedCents = receipts.reduce((sum, r) => sum + Number(r.expectedCents || 0), 0);
  assert.equal(expectedCents, Math.round((full.depositAmount + full.balanceAmount + full.complementAmount) * 100));
});
