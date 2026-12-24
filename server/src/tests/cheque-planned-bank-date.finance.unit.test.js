// specs/payments/cheque-planned-bank-date.md rules 24, 25 — a cheque the bank has not credited is still to come in, and the home reminds it.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  db, settlements, connect, chequeStay, creditCheque, uncredit,
} = require('./chequePlannedBankDateFixture');
const financeModel = require('../domains/finance/models/financeModel');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
const pendingCheques = require('../domains/finance/models/pendingChequesModel');
const chequesToDeposit = require('../domains/dashboard/controllers/chequesToDepositController');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const router = require('../domains/dashboard/routes/dashboard');
const { isReceptionAllowed } = require('../middleware/enforceRoleAccess').__test;

const today = todayIso();
const card = () => {
  let body = null;
  chequesToDeposit.get({}, { json: (b) => { body = b; return b; } });
  return body;
};
const collected = () => financeModel.getSummary({ from: addDaysToIsoDate(today, -60), to: addDaysToIsoDate(today, 60) });

// specs/payments/cheque-planned-bank-date.md rule 24
test('rule 24 — an uncredited cheque moves from « encaissé » to « à encaisser », the total unchanged; a credit moves it back', () => {
  connect();
  const before = collected();
  const stay = chequeStay({ paidDate: addDaysToIsoDate(today, -10), planned: today });
  const awaiting = collected();
  assert.equal(awaiting.totalCollected, before.totalCollected);
  assert.equal(pendingCheques.pending(db).length, 1);
  creditCheque(stay, 50000, `${today}T08:00:00.000Z`);
  assert.equal(pendingCheques.pending(db).length, 0);
  assert.equal(collected().totalCollected, before.totalCollected + 500);
});

// specs/payments/cheque-planned-bank-date.md rule 25
test('rule 25 — listed from the planned date on, gone once reconciled', () => {
  connect();
  const baseline = card().count;
  const later = chequeStay({ paidDate: today, planned: addDaysToIsoDate(today, 30) });
  assert.equal(card().count, baseline, 'not before its planned date');
  const due = chequeStay({ paidDate: addDaysToIsoDate(today, -5), planned: today, cheque: 30000 });
  const listed = card();
  assert.equal(listed.count, baseline + 1);
  assert.equal(listed.totalCents, 30000);
  const transaction = creditCheque(due, 30000, `${today}T08:00:00.000Z`);
  assert.equal(card().count, baseline);
  uncredit(transaction);
  assert.equal(card().count, baseline + 1);
  assert.ok(later.id);
});

// specs/payments/cheque-planned-bank-date.md rules 8, 9
test('rules 8, 9 — the row says when the cheque is planned, then the day the bank credited it', () => {
  connect();
  const stay = chequeStay({ paidDate: today, planned: addDaysToIsoDate(today, 20) });
  const row = () => buildLedger({
    row: db.prepare('SELECT * FROM reservations WHERE id = ?').get(stay.id),
    settlements: pendingCheques.withBankDays(db, settlements.listFor(stay.id)),
    today,
  }).rows.find((r) => r.key === 'balance');
  assert.match(row().stateLabel, /^Chèque reçu le .+ · encaissement prévu le /);
  const transaction = creditCheque(stay, 50000, `${today}T08:00:00.000Z`);
  assert.match(row().stateLabel, /^Chèque reçu le .+ · encaissé le /);
  uncredit(transaction);
  assert.match(row().stateLabel, /encaissement prévu le /);
});

// specs/payments/cheque-planned-bank-date.md rule 21
test('rule 21 — the pending list names the amount, the received and planned days and where each line opens', () => {
  connect();
  const planned = addDaysToIsoDate(today, 40);
  const stay = chequeStay({ paidDate: today, planned, cheque: 12300 });
  const item = pendingCheques.pending(db).find((c) => c.reservationId === stay.id);
  assert.deepEqual(
    [item.amountCents, item.receivedDate, item.plannedBankDate, item.opens],
    [12300, today, planned, `/reservations/${stay.id}`],
  );
});

// specs/payments/cheque-planned-bank-date.md rule 25, §4.3
test('rule 25 — GET /api/dashboard/cheques-to-deposit answers the due cheques, to the administrator only', () => {
  connect();
  const layer = router.stack.find((l) => l.route && l.route.path === '/cheques-to-deposit' && l.route.methods.get);
  let body = null;
  chequeStay({ paidDate: addDaysToIsoDate(today, -3), planned: today, cheque: 4200 });
  layer.route.stack[0].handle({}, { json: (b) => { body = b; return b; } });
  assert.equal(body.count, body.items.length);
  assert.equal(body.totalCents, body.items.reduce((sum, item) => sum + item.amountCents, 0));
  const item = body.items.find((i) => i.amountCents === 4200);
  assert.deepEqual(Object.keys(item).sort(), ['amountCents', 'label', 'opens', 'plannedBankDate', 'receivedDate']);
  assert.equal(isReceptionAllowed('GET', '/dashboard/cheques-to-deposit'), false);
});
