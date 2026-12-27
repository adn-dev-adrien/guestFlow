// specs/payments/cheque-planned-bank-date.md rules 4-7 — what a cheque's planned bank date may be, and who may record one.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const { validateSettlement, plannedBankDateError } = require('../domains/pricing/utils/paymentTenders');
const { updatePayment } = require('../domains/reservations/controllers/reservationsPaymentController');
const settlements = require('../domains/payments/models/paymentSettlementsModel');
const { todayIso } = require('../shared/localDate');

const RECEIVED = '2026-12-24'; // date-literal-ok — a fixture day, compared only with the days of this file
const cheque = (plannedBankDate) => ({ method: 'cheque', amountCents: 1000, plannedBankDate });
const check = (tenders) => validateSettlement({ tenders, dueCents: 1000, receivedDate: RECEIVED });

// specs/payments/cheque-planned-bank-date.md rule 4
test('rule 4 — required, a real day, from the received date to one year after it', () => {
  assert.equal(plannedBankDateError('cheque', undefined, RECEIVED), 'Date d\'encaissement prévue manquante.');
  assert.equal(plannedBankDateError('cheque', '2027-02-30', RECEIVED), 'Date d\'encaissement prévue manquante.'); // date-literal-ok — a day that does not exist
  assert.equal(plannedBankDateError('cheque', '2026-12-23', RECEIVED), 'L\'encaissement ne peut pas précéder la réception du chèque.'); // date-literal-ok — the eve of the fixture day
  assert.equal(plannedBankDateError('cheque', '2027-12-25', RECEIVED), 'Date trop lointaine : un an au plus après la réception.'); // date-literal-ok — one year and a day after the fixture day
  assert.equal(plannedBankDateError('cheque', RECEIVED, RECEIVED), null);
  assert.equal(plannedBankDateError('cheque', '2027-12-24', RECEIVED), null); // date-literal-ok — one year after the fixture day
  const refused = check([cheque(undefined)]);
  assert.equal(refused.ok, false);
  assert.equal(refused.field, 'plannedBankDate');
});

// specs/payments/cheque-planned-bank-date.md rule 5
test('rule 5 — no planned date on another method, « chèques-vacances » included', () => {
  for (const method of ['card', 'transfer', 'ancv', 'other']) {
    const refused = check([{ method, amountCents: 1000, plannedBankDate: RECEIVED }]);
    assert.equal(refused.ok, false, method);
  }
});

// specs/payments/cheque-planned-bank-date.md rules 6, 7
test('rules 6, 7 — several methods stay refused to reception on the fiche, and nothing is recorded', () => {
  db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (1, 'Gîte', 8, 0)").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Revue')").run();
  const today = todayIso();
  const id = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, finalPrice, complementAmount)
    VALUES (1, 1, ?, date(?, '+3 day'), 'direct', 2, 600, 30)`).run(today, today).lastInsertRowid);
  const call = (body) => {
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    updatePayment({ params: { id: String(id) }, body, user: { id: 2, role: 'reception' } }, res);
    return res;
  };
  const several = call({
    target: { kind: 'bucket', buckets: ['complement'] },
    tenders: [{ method: 'cheque', amountCents: 2000, plannedBankDate: today }, { method: 'card', amountCents: 1000 }],
  });
  assert.equal(several.statusCode, 403, JSON.stringify(several.body));
  assert.equal(settlements.listFor(id).length, 0);
});
