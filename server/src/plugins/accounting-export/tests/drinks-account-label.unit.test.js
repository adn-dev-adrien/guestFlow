// specs/accounting/accountant-accounting-export.md rule 42 — the operator's drinks account reads « Boissons » on the journal card and in the synthesis, never an empty name.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const { create: createController } = require('../controller');
const { buildStandaloneEntry } = require('../accountingModel');

const drink = buildStandaloneEntry({
  key: 'standalone:1:2027-03-10', date: '2027-03-10', totalCents: 1000, booksCents: 1000, cardCents: 1000, label: 'Vente hors séjour', client: { firstName: '', lastName: 'Passage' }, vatRate: null, // date-literal-ok — a payload date, compared with nothing of today
  groups: [{ vatClass: 'drinks', rate: 20, ttcCents: 1000, vatCents: 167 }], invoiceNumber: null,
});

test('rule 43 — the drinks line of the card carries the label « Boissons » on the account the plan names', () => {
  let body;
  createController({ encaissementsByMonth: () => [], standaloneSalesByMonth: () => [drink] }, { plan: () => ({ drinksRevenueAccount: '70700000' }) })
    .salesJson({ query: { month: '3', year: '2027' } }, { status: () => ({ json: () => {} }), json: (b) => { body = b; } });
  const line = body.entries[0].lines.find((l) => l.compte === '70700000');
  assert.equal(line.accountLabel, 'Boissons');
});
