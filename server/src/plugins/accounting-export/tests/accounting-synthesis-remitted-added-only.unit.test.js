// specs/accounting/accounting-synthesis.md rule 8 (reading 2026-12-09, loop 2 decisions-b1) — a remitted stay declared only for its added guests is
// a stay of ours to declare: its row adds its tax AND counts as one stay (root reading, loop 2); only the added-guests rows of a stay do not count again. Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DB_PATH = ':memory:';
const db = require('../../../database');
const { create: createSynthesisModel } = require('../synthesisModel');

const rows = [
  { reservationId: 1, taxAmount: 4.8 },
  { reservationId: 2, taxAmount: 2.4, addedOnly: true },
  { reservationId: 1, taxAmount: 1.2, addedGuestsRow: true },
];
const model = createSynthesisModel(db, { accountingModel: {}, finance: { getTouristTaxRows: () => rows }, dashboard: {}, paymentLinks: {} });

test('rule 8 — the tax of every row counts, a stay declared for its added guests alone counts as one stay', () => {
  // date-literal-ok: the model reads fixed rows, no calendar comparison
  const tax = model.touristTax({ from: '2026-01-01', to: '2026-01-31', today: '2026-06-15' });
  assert.equal(tax.amount, 8.4);
  assert.equal(tax.stays, 2);
});
