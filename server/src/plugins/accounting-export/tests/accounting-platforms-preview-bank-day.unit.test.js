// specs/accounting/journal-on-bank-credit-day.md rules 7, 15 — « Encaissements du mois » lists the month's placed sale entries, each on its bank day, like the journal cards above it.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, reservation } = require('../../../tests/testDb');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['online-payment'])) return;
const accountingController = require('../controller');

const db = testDb({ plugins: ['online-payment'] });
reservation(db, { id: 5 });
insertRow(db, 'payment_links', { id: 1, reservationId: 5, type: 'balance', status: 'paid', paidAt: '2026-11-30T10:00:00.000Z' }); // date-literal-ok — fixture day of the scenario, never compared with today

const entry = {
  reservationId: 5, kind: 'balance', paidDate: '2026-11-30', client: { firstName: 'Camille', lastName: 'Test' }, platform: 'direct', // date-literal-ok — fixture day of the scenario, never compared with today
  encaissementTtc: 100, encaissementNetTtc: 100, clientGrossAmount: null, commission: null,
};
const model = {
  bankDatabase: () => db,
  encaissementsByMonth: ({ month, year, windowFrom }) => {
    const from = windowFrom || `${year}-${String(month).padStart(2, '0')}-01`;
    return entry.paidDate >= from && entry.paidDate < `${year}-${String(month + 1).padStart(2, '0')}-01` ? [entry] : [];
  },
};
const rowsOf = (month) => {
  let body;
  accountingController.create(model).platformsPreview({ query: { month: String(month), year: '2026' } }, { json: (b) => { body = b; }, status: () => ({ json: (b) => { body = b; } }) });
  return body.rows.map((r) => r.date);
};

test('a link paid on 30/11 and credited the day after is a row of December (01/12), never of November', () => {
  assert.deepEqual(rowsOf(11), []);
  assert.deepEqual(rowsOf(12), ['2026-12-01']); // date-literal-ok — fixture day of the scenario, never compared with today
});
