// specs/payments/quote-full-or-installments.md rules 8, 22-23 — the fiche's installment card payload: « Règlement » settlement, the first installment named
// « Acompte », each row with its transfer reference (the number of the devis a stay was born from, the reservation's otherwise).
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, reservation } = require('./testDb');
const { buildPlanPayload, installmentLabel } = require('../domains/pricing/utils/installmentPlan');
const { referenceNumberOfStay, stayReference } = require('../domains/reservations/utils/stayTransferReference');

const TODAY = '2026-12-13'; // date-literal-ok: the clock is injected
const row = (number, cents, extra = {}) => ({ id: number, number, dueDate: `2027-0${number}-10`, amountCents: cents, paid: 0, amountEdited: 0, dateEdited: 0, ...extra });
const payload = (rows, extra = {}) => buildPlanPayload({
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  eligibility: { eligible: true, canCreate: rows.length === 0 }, rows, targetCents: 124000, today: TODAY, startDate: '2027-06-20', ...extra,
});

test('rule 22 — without a plan the stay is settled in full; with one, « En N fois »', () => {
  assert.deepEqual(payload([]).settlement, { kind: 'full', label: 'Paiement intégral' });
  assert.deepEqual(payload([row(1, 41300), row(2, 41300), row(3, 41400)]).settlement, { kind: 'installments', label: 'En 3 fois' });
  assert.deepEqual(payload([row(1, 62000), row(2, 62000)]).settlement, { kind: 'installments', label: 'En 2 fois' });
});

test('rule 8 — the first installment is the Acompte, the others Échéance n', () => {
  assert.deepEqual([1, 2, 3].map((n) => installmentLabel(n, 3)), ['Acompte', 'Échéance 2', 'Solde']);
  const rows = payload([row(1, 41300), row(2, 41300), row(3, 41400)]).installments;
  assert.deepEqual(rows.map((r) => r.label), ['Acompte', 'Échéance 2', 'Solde']);
});

test('rule 8 — an acompte collected before the plan keeps the name for itself: the plan\'s first row is an Échéance', () => {
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  const rows = payload([row(1, 41300), row(2, 41300)], { deposit: { amount: 300, paidDate: '2026-12-01', method: null } }).installments;
  assert.equal(rows[0].label, 'Échéance 1');
});

test('rule 23 — each row carries its reference when the stay has a number', () => {
  const rows = payload([row(1, 41300), row(2, 41300), row(3, 41400)], { referenceNumber: '2026-12-004' }).installments;
  assert.deepEqual(rows.map((r) => r.reference), ['2026-12-004 ACOMPTE', '2026-12-004 ECH2', '2026-12-004 SOLDE']);
  assert.deepEqual(payload([row(1, 124000)]).installments.map((r) => r.reference), [null]);
});

function db() {
  const memory = testDb();
  reservation(memory, { id: 1, kind: 'devis', devisNumber: '2026-12-004', convertedReservationId: 2 });
  reservation(memory, { id: 2, kind: 'reservation', reservationNumber: '202612007' });
  reservation(memory, { id: 3, kind: 'reservation', reservationNumber: '202612008' });
  return memory;
}

test('rule 14 — a stay born from a devis keeps its devis number; any other stay uses its reservation number', () => {
  const memory = db();
  const get = (id) => memory.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  assert.equal(referenceNumberOfStay(memory, get(1)), '2026-12-004');
  assert.equal(referenceNumberOfStay(memory, get(2)), '2026-12-004', 'converted: the number the guest already has');
  assert.equal(referenceNumberOfStay(memory, get(3)), '202612008');
  assert.equal(stayReference(memory, get(2), 'ECH2'), '2026-12-004 ECH2');
  assert.equal(stayReference(memory, null, 'ECH2'), '');
});
