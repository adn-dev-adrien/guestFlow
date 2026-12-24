// specs/payments/cheque-planned-bank-date.md rules 16-19, 22, 23 — the month and the day a cheque is booked.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  db, connect, chequeStay, creditCheque,
} = require('./chequePlannedBankDateFixture');
const { journalEntries } = require('../domains/finance/utils/accounting/accountingOutput');
const { skipWithout, optionalPlugin } = require('../plugins/sdk/testing');

const { create: createAccountingModel } = optionalPlugin(() => require('../plugins/accounting-export/accountingModel'));

const month = (m, year, id) => journalEntries({ month: m, year }, createAccountingModel(db)).filter((e) => Number(e.reservationId) === id);
const booked = (entries) => entries.map((e) => [e.paidDate, Math.round(e.encaissementTtc * 100)]);
const RECEIVED = '2026-12-10'; // date-literal-ok — fixture day; the journal is read month by month, never against today
const PLANNED = '2026-12-20'; // date-literal-ok — fixture day, reconciliation or its absence decides, never today

// specs/payments/cheque-planned-bank-date.md rules 16, 17
test('rules 16, 17 — received in December, credited in January: nothing in December, the whole cheque on the credit day', { skip: skipWithout(['accounting-export']) }, () => {
  connect();
  const stay = chequeStay({ paidDate: RECEIVED, planned: PLANNED });
  assert.deepEqual(month(12, 2026, stay.id), [], 'uncredited: no month');
  assert.deepEqual(month(1, 2027, stay.id), []);
  creditCheque(stay, 50000, '2027-01-04T08:00:00.000Z'); // date-literal-ok — fixture credit day
  assert.deepEqual(month(12, 2026, stay.id), []);
  assert.deepEqual(booked(month(1, 2027, stay.id)), [['2027-01-04', 50000]]); // date-literal-ok — the fixture credit day
});

// specs/payments/cheque-planned-bank-date.md rules 16, 17
test('rules 16, 17 — a partly covered cheque has no entry; credited four months later it is found', { skip: skipWithout(['accounting-export']) }, () => {
  connect();
  const stay = chequeStay({ paidDate: RECEIVED, planned: PLANNED });
  creditCheque(stay, 20000, '2027-04-05T08:00:00.000Z'); // date-literal-ok — fixture credit day
  assert.deepEqual(month(4, 2027, stay.id), []);
  creditCheque(stay, 30000, '2027-04-12T08:00:00.000Z'); // date-literal-ok — fixture credit day
  assert.deepEqual(booked(month(4, 2027, stay.id)), [['2027-04-12', 50000]]); // date-literal-ok — the latest fixture credit
});

// specs/payments/cheque-planned-bank-date.md rule 18
test('rule 18 — cheque and card: two entries that add up to the cent', { skip: skipWithout(['accounting-export']) }, () => {
  connect();
  const stay = chequeStay({ paidDate: RECEIVED, planned: PLANNED, cheque: 33333, total: 50000 });
  const before = month(12, 2026, stay.id);
  assert.equal(before.reduce((n, e) => n + Math.round(e.encaissementTtc * 100), 0), 16667, 'the card keeps its own entry');
  creditCheque(stay, 33333, '2026-12-22T08:00:00.000Z'); // date-literal-ok — fixture credit day
  const after = month(12, 2026, stay.id);
  assert.equal(after.reduce((n, e) => n + Math.round(e.encaissementTtc * 100), 0), 50000);
  assert.ok(after.some((e) => e.paidDate === '2026-12-22' && Math.round(e.encaissementTtc * 100) === 33333)); // date-literal-ok — the fixture credit day
});

// specs/payments/cheque-planned-bank-date.md rule 22
test('rule 22 — without a Qonto connection the planned day books the cheque, once it has come', { skip: skipWithout(['accounting-export']) }, () => {
  connect(false);
  const stay = chequeStay({ paidDate: '2026-11-10', planned: '2026-11-20' }); // date-literal-ok — a planned day already past, it stays past
  assert.deepEqual(booked(month(11, 2026, stay.id)), [['2026-11-20', 50000]]); // date-literal-ok — the fixture planned day
  const { todayIso } = require('../shared/localDate');
  const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
  const future = addDaysToIsoDate(todayIso(), 100);
  const waiting = chequeStay({ paidDate: todayIso(), planned: future });
  const [year, m] = future.split('-').map(Number);
  assert.deepEqual(month(m, year, waiting.id), []);
});

// specs/payments/cheque-planned-bank-date.md rule 23
test('rule 23 — a cheque recorded without a planned date is booked as before, on the payment day', { skip: skipWithout(['accounting-export']) }, () => {
  connect();
  const stay = chequeStay({ paidDate: RECEIVED, planned: null });
  assert.deepEqual(booked(month(12, 2026, stay.id)), [[RECEIVED, 50000]]);
});

// specs/payments/cheque-planned-bank-date.md rule 20
test('rule 20 — a cheque credited after a VAT change keeps the rate and the cut of the day it was received', { skip: skipWithout(['accounting-export']) }, () => {
  connect();
  const stay = chequeStay({ paidDate: RECEIVED, planned: PLANNED });
  const twin = chequeStay({ paidDate: RECEIVED, planned: null });
  const [asReceived] = month(12, 2026, twin.id);
  db.prepare(`INSERT INTO vat_periods (regime, rate, legalMention, basis, effectiveFrom) VALUES ('not_subject', 0, 'art_293_b', 'booking', ?)`).run('2027-01-01'); // date-literal-ok — the fixture's change, between the reception and the credit
  creditCheque(stay, 50000, '2027-02-03T08:00:00.000Z'); // date-literal-ok — fixture credit day
  const [credited] = month(2, 2027, stay.id);
  const cut = (entry) => ({ vat: entry.vatRatePercent, buckets: entry.buckets, tax: entry.taxTtc });
  assert.deepEqual(cut(credited), cut(asReceived));
  assert.ok(JSON.stringify(credited.buckets).includes('"vat"'));
  db.prepare("DELETE FROM vat_periods WHERE effectiveFrom = '2027-01-01'").run(); // date-literal-ok — the period inserted above
});

// specs/payments/cheque-planned-bank-date.md §7 — an exported month does not move (journal-on-bank-credit-day rule 13).
test('§7 — a month downloaded while the cheque was awaited is unchanged by the later credit', { skip: skipWithout(['accounting-export']) }, () => {
  connect();
  const stay = chequeStay({ paidDate: RECEIVED, planned: PLANNED, cheque: 30000, total: 50000 });
  const model = createAccountingModel(db);
  const exportedAt = Date.parse('2027-01-02T08:00:00Z'); // date-literal-ok — the fixture's download of December
  model.exportedMonths = () => ({ '2026-12': exportedAt });
  const read = (m, year) => journalEntries({ month: m, year }, model).filter((e) => Number(e.reservationId) === stay.id);
  const before = booked(read(12, 2026));
  assert.deepEqual(before, [[RECEIVED, 20000]], 'the card alone');
  const transaction = creditCheque(stay, 30000, '2027-01-05T08:00:00.000Z'); // date-literal-ok — fixture credit day
  db.prepare('UPDATE bank_reconciliation_lines SET createdAt = ? WHERE transactionId = ?').run('2027-01-05 09:00:00', transaction); // date-literal-ok — matched after the download
  assert.deepEqual(booked(read(12, 2026)), before);
  assert.deepEqual(booked(read(1, 2027)), [['2027-01-05', 30000]]); // date-literal-ok — the fixture credit day
});
