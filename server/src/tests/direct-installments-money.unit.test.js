// specs/payments/direct-installments.md rules 4, 5, 8, 22 and §4.1 — what a plan does to the money readers: the
// pricing engine (acompte and solde replaced, the rise on a settled plan goes to the arrival complement),
// the settlement figures, the ledger, the accounting export and the collection alert.
const test = require('node:test');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { remainingToPay, comptaCollected, isSettled, bucketStates } = require('../domains/pricing/utils/reservationSettlement');
const { computePaymentStatus } = require('../domains/pricing/utils/paymentStatus');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
const { buildPlanPayload } = require('../domains/pricing/utils/installmentPlan');
const { buildPaymentDeadlineRows } = require('../domains/payments/utils/paymentDeadlines');
const financeModel = require('../domains/finance/models/financeModel');
const { create: createAccountingModel } = optionalPlugin(() => require('../plugins/accounting-export/accountingModel'));
const { entryToStructured } = optionalPlugin(() => require('../plugins/accounting-export/accountingExport'));
const { testDb, insertRow, settings, property, client, option, reservation } = require('./testDb');

const round2 = (n) => Math.round(Number(n) * 100) / 100;

// ── The pricing engine ──────────────────────────────────────────────────────────────────────────────
function engineDb() {
  const db = testDb();
  // directDepositEnabled / depositEnabled: the hand-built tables lacked these columns, so the engine read the deposit as enabled; the real defaults are 0.
  settings(db, { vatRate: 10, directDepositEnabled: 1 });
  property(db, { id: 1, name: 'Maison', depositPercent: 30, depositEnabled: 1, balanceDaysBefore: 7 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  option(db, { id: 1, title: 'Ménage', priceType: 'per_stay', price: 50 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 1 });
  return db;
}

const STAY = {
  propertyId: 1, startDate: '2027-07-10', endDate: '2027-07-13', checkInTime: '15:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, selectedOptions: [], customOptions: [], selectedResources: [],
  depositPaid: false, balancePaid: false, discountPercent: 0, customPrice: '', bookingDate: '2026-10-01',
};

function planOn(db, bookingId, rows) {
  if (!db.prepare('SELECT 1 FROM reservations WHERE id = ?').get(bookingId)) reservation(db, { id: bookingId, propertyId: 1 });
  rows.forEach(([amountCents, paid], i) => db.prepare(
    'INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid) VALUES (?, ?, ?, ?, ?)',
  ).run(bookingId, i + 1, `2026-1${i}-27`, amountCents, paid ? 1 : 0));
}

test('rules 4, 5, 26 — without a plan the usual split stands; with one, acompte and solde are 0 and the pre-arrival amount is handed over', () => {
  const db = engineDb();
  const plain = calculateReservationQuote({ ...STAY, db, bookingId: 42 });
  assert.deepEqual([plain.depositAmount, plain.balanceAmount], [90, 210]);

  planOn(db, 42, [[10000, true], [10000, false], [10000, false]]);
  const planned = calculateReservationQuote({ ...STAY, db, bookingId: 42 });
  assert.deepEqual([planned.depositAmount, planned.balanceAmount], [0, 0]);
  assert.equal(planned.preArrivalAmount, 300, 'what the plan covers');
  assert.equal(planned.depositDueDate, null);
  assert.equal(planned.balanceDueDate, null, 'no acompte / solde deadline: no reminder, no cancellation clock');
  assert.equal(planned.complementAmount, 0, 'plan not settled: nothing rises to the complement');

  const other = calculateReservationQuote({ ...STAY, db, bookingId: 43 });
  assert.deepEqual([other.depositAmount, other.balanceAmount], [90, 210], 'another booking keeps its split');
});

test('rules 1, 26 — a stay that left the own channels ignores the plan, whatever the table still holds', () => {
  const db = engineDb();
  planOn(db, 42, [[15000, false], [15000, false]]);
  const onPlatform = calculateReservationQuote({ ...STAY, db, bookingId: 42, platform: 'Booking' });
  assert.notEqual(onPlatform.balanceAmount, 0);
});

test('rule 8 — a rise while the plan is not settled stays out of the arrival complement', () => {
  const db = engineDb();
  planOn(db, 42, [[10000, true], [10000, false], [10000, false]]);
  const quote = calculateReservationQuote({ ...STAY, db, bookingId: 42, selectedOptions: [{ optionId: 1, quantity: 1 }] });
  assert.equal(quote.preArrivalAmount, 350);
  assert.equal(quote.complementAmount, 0, 'the plan will absorb it (rebalanced after the save)');
});

test('rule 8 — a rise once every installment is paid goes to the arrival complement, as with acompte and solde', () => {
  const db = engineDb();
  planOn(db, 42, [[15000, true], [15000, true]]);
  const quote = calculateReservationQuote({ ...STAY, db, bookingId: 42, selectedOptions: [{ optionId: 1, quantity: 1 }] });
  assert.equal(quote.complementAmount, 50);
  assert.equal(quote.overCollectedTtc, 0);
});

test('rule 8 — a price drop below what was collected shows as trop-perçu, like a paid solde', () => {
  const db = engineDb();
  planOn(db, 42, [[15000, true], [15000, true]]);
  const quote = calculateReservationQuote({ ...STAY, db, bookingId: 42, endDate: '2027-07-12' });
  assert.equal(quote.finalPrice, 200);
  assert.equal(quote.overCollectedTtc, 100);
});

// ── Settlement ──────────────────────────────────────────────────────────────────────────────────────
const stay = (extra = {}) => ({
  finalPrice: 1000, depositAmount: 0, balanceAmount: 0, installmentsPaidAmount: 0, installmentsUnpaidAmount: 1000, ...extra,
});

test('rule 5 — remaining to pay and collected count the installments, the plan is a bucket of its own', () => {
  const none = stay();
  assert.equal(remainingToPay(none), 1000);
  assert.equal(comptaCollected(none), 0);
  const half = stay({ installmentsPaidAmount: 334, installmentsUnpaidAmount: 666 });
  assert.equal(remainingToPay(half), 666);
  assert.equal(comptaCollected(half), 334);
  assert.equal(round2(remainingToPay(half) + comptaCollected(half)), 1000, 'the invariant of the finance readers holds');
  assert.equal(isSettled(half), false);
  const done = stay({ installmentsPaidAmount: 1000, installmentsUnpaidAmount: 0 });
  assert.equal(isSettled(done), true);
  assert.equal(remainingToPay(done), 0);
  assert.deepEqual(bucketStates(done).installments, { amount: 1000, applicable: true, settled: true });
  assert.equal(bucketStates({ finalPrice: 500, depositAmount: 150 }).installments.applicable, false, 'no plan: not applicable, nothing changes');
});

test('rule 5 — the shared payment status takes the collected installments off what is due', () => {
  const status = computePaymentStatus(stay({ installmentsPaidAmount: 334, installmentsUnpaidAmount: 666 }), '2026-11-01');
  assert.equal(status.remainingDue, 666);
  assert.equal(status.paymentComplete, false);
  assert.equal(computePaymentStatus(stay({ installmentsPaidAmount: 1000, installmentsUnpaidAmount: 0 })).paymentComplete, true);
});

// ── Ledger ──────────────────────────────────────────────────────────────────────────────────────────
function payloadOf(overrides = {}) {
  const rows = [
    { id: 1, number: 1, dueDate: '2026-10-27', amountCents: 33400, paid: 1, paidDate: '2026-10-27', paidMethod: 'link', amountEdited: 0 },
    { id: 2, number: 2, dueDate: '2027-02-04', amountCents: 33400, paid: 0, amountEdited: 0 },
    { id: 3, number: 3, dueDate: '2027-05-15', amountCents: 33350, paid: 0, amountEdited: 0 },
  ];
  return buildPlanPayload({
    eligibility: { eligible: true, canCreate: false },
    rows, targetCents: 100150, today: '2026-11-02', startDate: '2027-06-14', balanceDaysBefore: 30, ...overrides,
  });
}

test('rule 5 — the ledger shows one row per installment instead of the acompte and solde rows', () => {
  const row = { id: 9, kind: 'reservation', platform: 'direct', startDate: '2027-06-14', finalPrice: 1001.5, ...stay({ installmentsPaidAmount: 334, installmentsUnpaidAmount: 667.5 }) };
  const ledger = buildLedger({ row, installmentPlan: payloadOf(), today: '2026-11-02' });
  const keys = ledger.rows.map((r) => r.key);
  assert.deepEqual(keys.slice(0, 3), ['installment-1', 'installment-2', 'installment-3']);
  assert.ok(!keys.includes('deposit') && !keys.includes('balance'));
  assert.deepEqual(ledger.rows.slice(0, 3).map((r) => r.label), ['Acompte', 'Échéance 2', 'Solde']);
  assert.deepEqual(ledger.rows.slice(0, 3).map((r) => r.amount), [334, 334, 333.5]);
  assert.equal(ledger.rows[0].state, 'paid');
  assert.equal(ledger.rows[0].paidDate, '2026-10-27');
  assert.match(ledger.rows[0].stateLabel, /Payée le 27\/10 · lien/);
  assert.match(ledger.rows[1].stateLabel, /^À percevoir jusqu'au 04\/02$/);
  assert.equal(ledger.remaining, 667.5, 'reservationSettlement.remainingToPay, no arithmetic of its own');
  assert.equal(ledger.settled, false);
});

test('rule 14 — a late installment reads « En retard depuis le … » in the ledger', () => {
  const row = { id: 9, kind: 'reservation', platform: 'direct', startDate: '2027-06-14', finalPrice: 1001.5, ...stay({ installmentsPaidAmount: 334, installmentsUnpaidAmount: 667.5 }) };
  const ledger = buildLedger({ row, installmentPlan: payloadOf({ today: '2027-02-10' }), today: '2027-02-10' });
  assert.equal(ledger.rows[1].state, 'late');
  assert.equal(ledger.rows[1].stateLabel, 'En retard depuis le 04/02');
});

test('rule 8 — a plan above the stay adds the warning row « Échéancier au-dessus du séjour »', () => {
  const row = { id: 9, kind: 'reservation', platform: 'direct', startDate: '2027-06-14', finalPrice: 976.5, ...stay({ installmentsPaidAmount: 334, installmentsUnpaidAmount: 667.5 }) };
  const ledger = buildLedger({ row, installmentPlan: payloadOf({ targetCents: 97650 }), today: '2026-11-02' });
  const gap = ledger.rows.find((r) => r.key === 'installmentGap');
  assert.deepEqual([gap.label, gap.amount, gap.tone], ['Échéancier au-dessus du séjour', 25, 'warning']);
});

test('rule 13 — an installment brought back to the arrival day is flagged', () => {
  const row = { id: 9, kind: 'reservation', platform: 'direct', startDate: '2027-03-01', finalPrice: 1001.5, ...stay({ installmentsUnpaidAmount: 1001.5 }) };
  const rows = [
    { id: 1, number: 1, dueDate: '2026-10-27', amountCents: 50000, paid: 0, amountEdited: 0 },
    { id: 2, number: 2, dueDate: '2027-03-01', amountCents: 50150, paid: 0, amountEdited: 0 },
  ];
  const ledger = buildLedger({ row, installmentPlan: payloadOf({ rows, startDate: '2027-03-01' }), today: '2026-11-02' });
  assert.deepEqual(ledger.rows[1].detail.warnings, [{ tone: 'warning', label: 'Date ramenée à l\'arrivée' }]);
});

test('without a plan the ledger keeps its acompte and solde rows', () => {
  const row = { id: 9, kind: 'reservation', platform: 'direct', startDate: '2027-06-14', finalPrice: 500, depositAmount: 150, balanceAmount: 350 };
  const ledger = buildLedger({ row, installmentPlan: { eligible: true, installments: [] }, today: '2026-11-02' });
  assert.deepEqual(ledger.rows.slice(0, 2).map((r) => r.key), ['deposit', 'balance']);
});

// ── Finance and accounting ──────────────────────────────────────────────────────────────────────────
function booksDb() {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Gîte' });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  return db;
}

function plannedStay(db, { tax = 0 } = {}) {
  db.prepare(`INSERT INTO reservations (id, propertyId, clientId, startDate, endDate, finalPrice, totalPrice, touristTaxTotal,
      installmentsPaidAmount, installmentsUnpaidAmount, installmentsTarget)
    VALUES (1, 1, 1, '2027-06-14', '2027-06-17', 600, 600, ?, 200, 400, 600 + ?)`).run(tax, tax);
  const add = db.prepare('INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid, paidDate, paidMethod) VALUES (1, ?, ?, ?, ?, ?, ?)');
  add.run(1, '2027-01-10', 20000, 1, '2027-01-10', 'transfer');
  add.run(2, '2027-03-10', 20000, 1, '2027-03-12', 'link');
  add.run(3, '2027-05-10', 20000, 0, null, null);
  return db;
}
// installmentsPaidAmount above is kept in step with the rows by the model: here, two paid out of three.

test('rule 5 — the finance readers see the installments collected as money received', () => {
  const db = plannedStay(booksDb());
  db.prepare('UPDATE reservations SET installmentsPaidAmount = 400, installmentsUnpaidAmount = 200 WHERE id = 1').run();
  const summary = financeModel.buildModel(db).getSummary({ from: '2027-01-01', to: '2027-12-31' });
  assert.equal(summary.totalCollected, 400);
});

test('rule 29 — accounting: each paid installment is an encaissement of its own, at its paid date, booked like a solde', { skip: skipWithout(['accounting-export']) }, () => {
  const db = plannedStay(booksDb());
  const accounting = createAccountingModel(db);
  const january = accounting.encaissementsByMonth({ month: 1, year: 2027 });
  const march = accounting.encaissementsByMonth({ month: 3, year: 2027 });
  const may = accounting.encaissementsByMonth({ month: 5, year: 2027 });
  assert.deepEqual([january.length, march.length, may.length], [1, 1, 0], 'the unpaid one books nothing');
  const [entry] = january;
  assert.equal(entry.kind, 'installment');
  assert.deepEqual(entry.installment, { number: 1, count: 3 });
  assert.equal(entry.paidDate, '2027-01-10');
  assert.equal(entry.encaissementTtc, 200);
  assert.equal(entry.taxTtc, 0);
  const structured = entryToStructured(entry);
  const debit = structured.lines.filter((l) => Number(l.debit) > 0).reduce((s, l) => s + Number(l.debit), 0);
  const credit = structured.lines.filter((l) => Number(l.credit) > 0).reduce((s, l) => s + Number(l.credit), 0);
  assert.equal(round2(debit), 200);
  assert.equal(round2(credit), 200, 'the entry balances');
});

test('accounting — the tourist tax rides the last installment, the stay served first, so the books add up to the tax', { skip: skipWithout(['accounting-export']) }, () => {
  const db = plannedStay(booksDb(), { tax: 31 });
  db.prepare('UPDATE reservation_installments SET amountCents = 21000, paid = 1, paidDate = ? WHERE reservationId = 1').run('2027-01-10');
  db.prepare('UPDATE reservation_installments SET paidDate = ? WHERE reservationId = 1 AND number = 2').run('2027-03-10');
  db.prepare('UPDATE reservation_installments SET paidDate = ?, amountCents = 21100 WHERE reservationId = 1 AND number = 3').run('2027-05-10');
  db.prepare('UPDATE reservations SET installmentsTarget = 631, installmentsPaidAmount = 630, installmentsUnpaidAmount = 0 WHERE id = 1').run();
  const accounting = createAccountingModel(db);
  const entries = [1, 3, 5].flatMap((month) => accounting.encaissementsByMonth({ month, year: 2027 }));
  assert.deepEqual(entries.map((e) => e.encaissementTtc), [210, 210, 211]);
  assert.deepEqual(entries.map((e) => e.taxTtc), [0, 0, 31], 'the stay is served first: the last installment carries the whole tax');
  assert.equal(round2(entries.reduce((sum, e) => sum + e.taxTtc, 0)), 31);
});

// ── The collection alert ────────────────────────────────────────────────────────────────────────────
test('rule 22 — an installment unpaid three days after its due date joins the payment-deadline card, one row per stay', () => {
  const late = [
    { id: 2, reservationId: 9, number: 2, dueDate: '2027-02-04', amountCents: 33400, reservationNumber: '2026-10-001', startDate: '2027-06-14', endDate: '2027-06-21', firstName: 'Camille', lastName: 'Martin', email: 'c@example.com', propertyName: 'La Granja' },
    { id: 3, reservationId: 9, number: 3, dueDate: '2027-02-10', amountCents: 33350, reservationNumber: '2026-10-001', startDate: '2027-06-14', endDate: '2027-06-21', firstName: 'Camille', lastName: 'Martin', email: 'c@example.com', propertyName: 'La Granja' },
  ];
  const rows = buildPaymentDeadlineRows([], '2027-02-12', late);
  assert.equal(rows.length, 1);
  assert.deepEqual(
    [rows[0].state, rows[0].severity, rows[0].totalDue, rows[0].installmentsDue, rows[0].dueDate, rows[0].daysLate, rows[0].canRemind, rows[0].canCancel],
    ['installment_overdue', 'warning', 667.5, 2, '2027-02-04', 8, false, false],
  );
});

test('rule 22 — a snoozed card, or a stay over for more than a month, hides the installment row', () => {
  const base = { id: 2, reservationId: 9, number: 2, dueDate: '2027-02-04', amountCents: 33400, startDate: '2027-06-14', endDate: '2027-06-21', firstName: 'C', lastName: 'M', propertyName: 'P' };
  assert.equal(buildPaymentDeadlineRows([], '2027-02-12', [{ ...base, paymentAlertSnoozedUntil: '2027-02-20' }]).length, 0);
  assert.equal(buildPaymentDeadlineRows([], '2027-08-12', [base]).length, 0);
});
