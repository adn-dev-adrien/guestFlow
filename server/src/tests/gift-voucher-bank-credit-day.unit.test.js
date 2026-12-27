// specs/accounting/journal-on-bank-credit-day.md rules 2, 5, 13, 14 — a gift voucher sold online is dated on its bank credit day (or the expected payout day of its link),
// the entries of its VAT rates move together, an exported month never moves.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow } = require('./testDb');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['online-payment'])) return;
const { place } = require('../domains/finance/models/bankCreditDays');

const NOV = { month: 11, year: 2026 };
const DEC = { month: 12, year: 2026 };
const EXPORTED_NOV = { '2026-11': Date.parse('2026-12-01T10:00:00.000Z') }; // date-literal-ok — fixture day of the scenario, never compared with today

// The voucher's entries carry its own id (`giftVoucher:4`), its credits and its link the id of its order (`giftVoucher:6`): `creditKey`.
const voucher = (orderId, paidDate, rate = null) => ({
  reservationId: null, kind: 'standalone', direction: 'standalone', standaloneKey: rate == null ? `giftVoucher:${orderId - 2}` : `giftVoucher:${orderId - 2}:${rate}`, creditKey: `giftVoucher:${orderId}`, paidDate,
});
function bank({ paidAt, linkId = 31, voucherId = 6 }) {
  const db = testDb({ plugins: ['online-payment'] });
  insertRow(db, 'payment_links', { id: linkId, reservationId: null, type: 'complement', status: 'paid', paidAt, saleRef: `giftVoucher:${voucherId}`, amountCents: 7000 });
  return db;
}
const credit = (db, id, settledAt, ledgerKey, createdAt = settledAt) => {
  insertRow(db, 'bank_transactions', { id, bankAccountId: 'acc', amountCents: 7000, currency: 'EUR', settledAt, fetchedAt: settledAt });
  insertRow(db, 'bank_reconciliation_lines', { transactionId: id, reservationId: 0, ledgerKey, amountCents: 7000, createdAt });
};
const days = (entries) => entries.map((e) => e.paidDate);

test('rule 2 — a voucher paid 30/11 and credited 01/12 is a December entry on the 01/12, not in November', () => {
  const db = bank({ paidAt: '2026-11-30T10:00:00.000Z' }); // date-literal-ok — fixture day of the scenario, never compared with today
  credit(db, 'tx', '2026-12-01T06:00:00.000Z', 'sale:giftVoucher:6:2026-11-30:link-31'); // date-literal-ok — fixture day of the scenario, never compared with today
  const entry = voucher(6, '2026-11-30'); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place([entry], NOV, db), []);
  assert.deepEqual(days(place([entry], DEC, db)), ['2026-12-01']); // date-literal-ok — fixture day of the scenario, never compared with today
});

test('rule 5 — the same voucher not reconciled yet is dated on the expected payout day, the day after the payment', () => {
  const db = bank({ paidAt: '2026-11-30T10:00:00.000Z' }); // date-literal-ok — fixture day of the scenario, never compared with today
  const entry = voucher(6, '2026-11-30'); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place([entry], NOV, db), []);
  assert.deepEqual(days(place([entry], DEC, db)), ['2026-12-01']); // date-literal-ok — fixture day of the scenario, never compared with today
});

test('rule 2 — a voucher with two VAT rates: both entries move together, and `giftVoucher:6` never reads the credit of `giftVoucher:60`', () => {
  const db = bank({ paidAt: '2026-11-30T10:00:00.000Z' }); // date-literal-ok — fixture day of the scenario, never compared with today
  credit(db, 'tx', '2026-12-02T06:00:00.000Z', 'sale:giftVoucher:6:2026-11-30:link-31'); // date-literal-ok — fixture day of the scenario, never compared with today
  credit(db, 'other', '2026-12-20T06:00:00.000Z', 'sale:giftVoucher:60:2026-11-30:link-99'); // date-literal-ok — fixture day of the scenario, never compared with today
  const rates = [voucher(6, '2026-11-30', 20), voucher(6, '2026-11-30', 5.5)]; // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place(rates, NOV, db), []);
  assert.deepEqual(days(place(rates, DEC, db)), ['2026-12-02', '2026-12-02']); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(days(place([voucher(60, '2026-11-30')], DEC, db)), ['2026-12-20']); // date-literal-ok — fixture day of the scenario, never compared with today
});

test('rule 13 — a voucher paid 28/11, November exported 01/12, credit of 02/12 reconciled 03/12: November keeps it on its expected day 29/11, December does not hold it', () => {
  const db = bank({ paidAt: '2026-11-28T10:00:00.000Z' }); // date-literal-ok — fixture day of the scenario, never compared with today
  credit(db, 'tx', '2026-12-02T06:00:00.000Z', 'sale:giftVoucher:6:2026-11-28:link-31', '2026-12-03T09:00:00.000Z'); // date-literal-ok — fixture day of the scenario, never compared with today
  const entry = voucher(6, '2026-11-28'); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(days(place([entry], NOV, db, EXPORTED_NOV)), ['2026-11-29']); // date-literal-ok — fixture day of the scenario, never compared with today
  assert.deepEqual(place([entry], DEC, db, EXPORTED_NOV), []);
  assert.deepEqual(days(place([entry], DEC, db, {})), ['2026-12-02'], 'a month not exported yet still follows the bank day'); // date-literal-ok — fixture day of the scenario, never compared with today
});
