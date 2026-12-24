// specs/payments/cheque-planned-bank-date.md rules 1, 6-7 — « Chèque » at the check-out SAS: the amount is the server's, stored as a settlement
// of one line with its planned date, from reception too.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../../../database');
require('../../sdk/registry').configure({ isActive: () => true, allows: () => true });
const sas = require('../controller');
const settlements = require('../../../domains/payments/models/paymentSettlementsModel');
const { getTodayIsoDate } = require('../../../domains/pricing/utils/reservationHelpers');

const TODAY = getTodayIsoDate();
db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (1, 'Gîte', 8, 0)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Revue')").run();

function leavingToday() {
  return Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, finalPrice,
      balanceAmount, balancePaid, balancePaidDate, endOfStayComplementAmount, endOfStayComplementDetail, checkInDone, arrivalSasDoneAt)
    VALUES (1, 1, date(?, '-4 day'), ?, 'direct', 2, 500, 500, 1, date(?, '-10 day'), 122, ?, 1, date(?, '-4 day'))`)
    .run(TODAY, TODAY, TODAY, JSON.stringify([{ key: 'custom:menage', label: 'Ménage', amount: 122 }]), TODAY).lastInsertRowid);
}

const commit = (id, body) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  sas.commitDeparture({ params: { id: String(id) }, body: { displayedDepartureTotal: 122, ...body }, user: { role: 'reception' } }, res);
  return res;
};

// specs/payments/cheque-planned-bank-date.md rules 6, 7
test('rules 6, 7 — reception takes a cheque at the check-out: paid, one line with its planned date', () => {
  const id = leavingToday();
  const res = commit(id, { complementsCheque: { plannedBankDate: TODAY } });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.warning, null);
  assert.equal(db.prepare('SELECT endOfStayComplementPaid FROM reservations WHERE id = ?').get(id).endOfStayComplementPaid, 1);
  const [s] = settlements.listFor(id);
  assert.deepEqual(s.tenders.map((t) => [t.method, t.amountCents, t.plannedBankDate]), [['cheque', 12200, TODAY]]);
});

// specs/payments/cheque-planned-bank-date.md rule 4
test('rule 4 — a cheque without its planned date writes nothing', () => {
  const id = leavingToday();
  const res = commit(id, { complementsCheque: {} });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.field, 'plannedBankDate');
  assert.equal(db.prepare('SELECT endOfStayComplementPaid FROM reservations WHERE id = ?').get(id).endOfStayComplementPaid, 0);
});

// specs/payments/cheque-planned-bank-date.md §4.3 — the home's « Chèque » answers the warning of a settlement it could not record.
test('§4.3 — the pending complement by cheque says when its date could not be recorded', () => {
  const pending = require('../pendingController');
  const service = require('../../../domains/payments/utils/paymentSettlementService');
  const id = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, finalPrice, complementAmount, complementPaid,
      balancePaid, checkInDone, arrivalSasDoneAt) VALUES (1, 1, ?, date(?, '+2 day'), 'direct', 2, 530, 30, 0, 1, 1, ?)`).run(TODAY, TODAY, TODAY).lastInsertRowid);
  const record = service.record;
  service.record = () => ({ ok: false, status: 409, error: 'x' });
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  try {
    pending.settle({ params: { id: String(id) }, body: { item: 'complement', mode: 'cheque', plannedBankDate: TODAY }, user: { role: 'admin' } }, res);
  } finally {
    service.record = record;
  }
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.warning.code, 'SPLIT_NOT_RECORDED');
});
