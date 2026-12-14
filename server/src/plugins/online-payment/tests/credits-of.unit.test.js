// specs/accounting/online-sale-invoices.md rule 15 — the plugins never name Mollie: they ask the core's payments service which credits carry a payment link's money. Nothing registered
// answers « none »; a provider that registers answers for every plugin.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const payments = require('../../../domains/payments/utils/basketPayments');

registry.configure({ isActive: () => true, allows: () => true });
test.beforeEach(() => { registry.reset(); registry.configure({ isActive: () => true, allows: () => true }); });

test('rule 15 — with no provider registered, no credit is known, no view is drawn, and nothing is joined', async () => {
  assert.deepEqual(await payments.creditsOf('12'), []);
  assert.equal(payments.attachmentView({ invoiceId: 'x', paymentLinkId: '12' }), null);
  assert.deepEqual(await payments.attachToCredits({ invoiceId: 'x', paymentLinkId: '12' }), { attached: 0 });
  await assert.rejects(() => payments.attachInvoice({ invoiceId: 'x', transactionId: 't' }), /NO_PAYMENT_PROVIDER/);
  assert.equal(payments.invoiceOf('12'), null);
});

test('rule 15, specs/plugins/plugins-phase-1-sdk.md rule 69 — the provider that registers answers: its credits, its view, its joins', async () => {
  const joined = [];
  createContext('some-provider', {}).paymentCredits({
    creditsOf: (linkId) => [{ part: 'immediate', transactionId: `tx-${linkId}`, settledOn: '2026-12-01' }], // date-literal-ok: a fixed answer of a stub
    attachmentView: () => ({ state: 'attached', creditLabel: 'Fictif', parts: [] }),
    attachToCredits: async (args) => { joined.push(args); return { attached: 1 }; },
    attachInvoice: async () => ({ state: 'attached' }),
  });
  assert.deepEqual(await payments.creditsOf('12'), [{ part: 'immediate', transactionId: 'tx-12', settledOn: '2026-12-01' }]); // date-literal-ok: a fixed answer of a stub
  assert.equal(payments.attachmentView({ invoiceId: 'x' }).creditLabel, 'Fictif');
  assert.deepEqual(await payments.attachToCredits({ invoiceId: 'x', paymentLinkId: '12' }), { attached: 1 });
  assert.deepEqual(joined, [{ invoiceId: 'x', paymentLinkId: '12' }]);
});

test('rule 15 — a provider is declared once per instance, and a half answer is refused', () => {
  const full = {
    creditsOf: () => [], attachmentView: () => null, attachToCredits: async () => ({}), attachInvoice: async () => ({}),
  };
  createContext('first-provider', {}).paymentCredits(full);
  assert.throws(() => createContext('second-provider', {}).paymentCredits({ creditsOf: () => [] }), /lacks "attachmentView"/);
  assert.throws(() => createContext('first-provider', {}).paymentCredits(full), /already declared/);
});

test('rule 14, specs/plugins/plugins-phase-1-sdk.md rule 69 — the plugins that sell say where their invoices are: the first that knows the link answers, a dead plugin is not asked', () => {
  createContext('seller-a', {}).saleInvoices(({ paymentLinkId }) => (paymentLinkId === '1' ? { invoiceId: 'inv-a' } : null));
  createContext('seller-b', {}).saleInvoices(({ paymentLinkId }) => (paymentLinkId === '2' ? { invoiceId: 'inv-b' } : null));
  assert.deepEqual(payments.invoiceOf('1'), { invoiceId: 'inv-a', pluginId: 'seller-a' });
  assert.deepEqual(payments.invoiceOf('2'), { invoiceId: 'inv-b', pluginId: 'seller-b' });
  assert.equal(payments.invoiceOf('3'), null);
  registry.configure({ isActive: (id) => id !== 'seller-b', allows: () => true });
  assert.equal(payments.invoiceOf('2'), null);
});
