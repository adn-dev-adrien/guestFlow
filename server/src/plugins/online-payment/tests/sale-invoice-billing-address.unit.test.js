// specs/accounting/sale-invoice-billing-address.md rule 8 — an address refusal of Qonto is a plain refusal, never a state of its own.
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildQontoClient } = require('../../../domains/payments/utils/qonto/qontoClient');
const { createQontoInvoiceIssuer } = require('../invoiceIssuer');
const { todayIso } = require('../../../shared/localDate');

const TODAY = todayIso();

test('rule 8 — a 422 about the address is ISSUER_REFUSED with Qonto\'s message, never a state of its own', async () => {
  const refusing = async () => ({ ok: false, status: 422, text: async () => JSON.stringify({ errors: [{ detail: 'billing_address must have a value' }] }), headers: { get: () => null } });
  const client = buildQontoClient({ sandbox: false, clientId: 'cid', clientSecret: 'sec', fetchImpl: refusing, retry: { maxAttempts: 1 } });
  const issuer = createQontoInvoiceIssuer({ store: () => ({ qontoConnected: () => true }), iban: () => 'FR76', withQontoImpl: (_o, fn) => fn(client, 'at') });
  const { error, warn } = console;
  console.error = () => {}; console.warn = () => {};
  try {
    await assert.rejects(() => issuer.issue({
      idempotencyKey: 'k', client: { firstName: '', lastName: '', clientId: null }, issueDate: TODAY, performanceDate: TODAY, items: [{ title: 'Bon', amountCents: 7000, vatRate: 20 }], discount: null, expectedTotalCents: 7000, paid: true,
    }), (err) => err.code === 'ISSUER_REFUSED' && /billing_address/.test(err.message));
  } finally {
    console.error = error; console.warn = warn;
  }
});
