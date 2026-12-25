// specs/reservations/reservation-fiche-declutter.md rules 14-17, §5 — the cheque number: validation, correction, wording, column.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const {
  db, settlements, connect, chequeStay,
} = require('./chequePlannedBankDateFixture');
const service = require('../domains/payments/utils/paymentSettlementService');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const {
  normalizeChequeNumber, validateSettlement, keepChequeNumber, linesText,
} = require('../domains/pricing/utils/paymentTenders');
const { chequeSentence } = require('../domains/reservations/utils/chequeWording');
const { run: migrate } = require('../migrations/chequePlannedBankDateMigration');

const today = todayIso();
const received = addDaysToIsoDate(today, -10);
const planned = addDaysToIsoDate(today, 5);

test('rule 15 — spaces removed, 1 to 20 digits kept as text, leading zeros survive', () => {
  assert.deepEqual(normalizeChequeNumber('cheque', ' 0012 345 67 '), { value: '001234567' });
  assert.deepEqual(normalizeChequeNumber('cheque', '1'), { value: '1' });
  assert.deepEqual(normalizeChequeNumber('cheque', '9'.repeat(20)), { value: '9'.repeat(20) });
  for (const empty of [undefined, null, '', '   ']) assert.deepEqual(normalizeChequeNumber('cheque', empty), { value: null });
});

test('rule 15 — letters, 21 digits and a number on another method are refused on the field', () => {
  for (const bad of ['12A45', '9'.repeat(21), '12-34']) {
    assert.deepEqual(normalizeChequeNumber('cheque', bad), { error: 'Numéro de chèque : chiffres uniquement.' });
  }
  assert.ok(normalizeChequeNumber('card', '1234').error);
  const refused = validateSettlement({ tenders: [{ method: 'cheque', amountCents: 5000, plannedBankDate: planned, chequeNumber: 'abc' }], dueCents: 5000 });
  assert.deepEqual([refused.ok, refused.field, refused.error], [false, 'chequeNumber', 'Numéro de chèque : chiffres uniquement.']);
  const onCard = validateSettlement({ tenders: [{ method: 'card', amountCents: 5000, chequeNumber: '123' }], dueCents: 5000 });
  assert.deepEqual([onCard.ok, onCard.field], [false, 'chequeNumber']);
});

test('rule 15 — a valid number rides on the cheque line only', () => {
  const ok = validateSettlement({
    tenders: [{ method: 'cheque', amountCents: 3000, plannedBankDate: planned, chequeNumber: '12 34' }, { method: 'card', amountCents: 2000 }], dueCents: 5000,
  });
  assert.equal(ok.ok, true, ok.error);
  assert.deepEqual(ok.lines.map((l) => l.chequeNumber), ['1234', undefined]);
});

test('rule 16 — a correction keeps the number it does not mention, changes it, or clears it with null or an empty string', () => {
  connect();
  const stay = chequeStay({ paidDate: received, planned });
  const lineOf = (tenders) => ({ method: 'cheque', amountCents: 50000, plannedBankDate: planned, ...tenders });
  const edit = (tenders) => service.modify({ reservationId: stay.id, settlementId: stay.settlementId, date: received, tenders: [lineOf(tenders)], shortfall: null });
  const stored = () => settlements.listFor(stay.id)[0].tenders[0].chequeNumber || null;
  assert.equal(edit({ chequeNumber: '1234567' }).ok, true);
  assert.equal(stored(), '1234567');
  assert.equal(edit({}).ok, true);
  assert.equal(stored(), '1234567', 'omitted: kept');
  assert.equal(edit({ chequeNumber: '7654321' }).ok, true);
  assert.equal(stored(), '7654321');
  assert.equal(edit({ chequeNumber: null }).ok, true);
  assert.equal(stored(), null, 'null clears');
  edit({ chequeNumber: '55' });
  assert.equal(edit({ chequeNumber: '' }).ok, true);
  assert.equal(stored(), null, 'empty string clears');
  const refused = edit({ chequeNumber: 'x1' });
  assert.deepEqual([refused.ok, refused.field], [false, 'chequeNumber']);
});

test('rule 16 — the history says the number', () => {
  connect();
  const stay = chequeStay({ paidDate: received, planned });
  service.modify({
    reservationId: stay.id, settlementId: stay.settlementId, date: received,
    tenders: [{ method: 'cheque', amountCents: 50000, plannedBankDate: planned, chequeNumber: '1234567' }], shortfall: null,
  });
  const change = JSON.parse(db.prepare('SELECT changedFields FROM reservation_history WHERE reservationId = ? ORDER BY id DESC').get(stay.id).changedFields)[0];
  assert.match(change.to, /Chèque n° 1234567 500,00/);
  assert.doesNotMatch(change.from, /n°/);
});

test('keepChequeNumber leaves other lines and absent stored numbers alone', () => {
  const typed = [{ method: 'cheque', amountCents: 1 }, { method: 'card', amountCents: 2 }];
  assert.equal(keepChequeNumber([{ method: 'cheque', chequeNumber: null }], typed), typed);
  assert.deepEqual(keepChequeNumber([{ method: 'cheque', chequeNumber: '9' }], typed).map((t) => t.chequeNumber), ['9', undefined]);
});

test('rule 17 — the fiche wording carries the number; without it the sentence is the one of v4.36.0', () => {
  const day = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
  assert.equal(chequeSentence({ chequeNumber: '1234567', plannedBankDate: '2026-01-15' }, '2026-12-25', day), 'Chèque n° 1234567 reçu le 25/12 · encaissement prévu le 15/01'); // date-literal-ok: a stored value or an input of a pure function, never compared with today
  assert.equal(chequeSentence({ plannedBankDate: '2026-01-15' }, '2026-12-25', day), 'Chèque reçu le 25/12 · encaissement prévu le 15/01'); // date-literal-ok: a stored value or an input of a pure function, never compared with today
  assert.match(linesText([{ method: 'cheque', amountCents: 5000, chequeNumber: '42' }]), /^Chèque n° 42 50,00/);
});

test('§5 — the column is added once to a database without it, existing rows stay null', () => {
  const old = new Database(':memory:');
  // legacy schema: the table as v4.36.0 left it, before the column this migration adds
  old.exec('CREATE TABLE payment_tenders (id INTEGER PRIMARY KEY, plannedBankDate TEXT)');
  old.prepare('INSERT INTO payment_tenders (plannedBankDate) VALUES (?)').run('2026-12-30'); // date-literal-ok: a stored value or an input of a pure function, never compared with today
  migrate(old);
  migrate(old);
  assert.equal(old.prepare('PRAGMA table_info(payment_tenders)').all().filter((c) => c.name === 'chequeNumber').length, 1);
  assert.equal(old.prepare('SELECT chequeNumber FROM payment_tenders').get().chequeNumber, null);
});
