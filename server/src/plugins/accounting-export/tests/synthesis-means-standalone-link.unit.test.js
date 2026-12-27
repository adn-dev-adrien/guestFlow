// specs/accounting/accounting-synthesis.md rule 55 (amended round 2) — a sale outside a stay paid through a payment link shows as « Lien de paiement » in the
// breakdown by means; one without a link stays « Marqué perçu ». Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DB_PATH = ':memory:';
const db = require('../../../database');
const { create: createSynthesisModel } = require('../synthesisModel');

const means = createSynthesisModel(db, { accountingModel: {}, finance: {}, dashboard: {}, paymentLinks: {} }).meansResolver();
const sale = (salePayments) => ({ reservationId: null, kind: 'standalone', direction: 'standalone', standaloneKey: 'bath-1', salePayments });

test('rule 55 — a sale outside a stay paid by a payment link is a « Lien de paiement »', () => {
  assert.equal(means(sale([{ id: 7, linkId: 12 }])), 'paymentLink');
});

test('rule 55 — a sale outside a stay with no link stays « Marqué perçu »', () => {
  assert.equal(means(sale([{ id: 7, linkId: null }])), 'recorded');
  assert.equal(means(sale([])), 'recorded');
  assert.equal(means({ ...sale(undefined), salePayments: undefined }), 'recorded');
});
