// specs/accounting/qonto-online-payouts.md rules 14-16 — « Voir la facture » may frame its blob: PDF in production, and « Ouvrir dans Qonto » opens the invoice
// itself at the address measured on a real one. All HTTP is stubbed. Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildHelmetOptions } = require('../../../domains/settings/utils/securityConfig');
const { buildQontoClient } = require('../../../domains/payments/utils/qonto/qontoClient');
const { createQontoInvoiceIssuer } = require('../invoiceIssuer');
const { createSettingsStore } = require('../settingsStore');

const REFUSAL = 'Qonto n’a pas pu être ouvert. Réessayez dans un instant.';

function settingsOf(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { get: (k) => values.get(k) || '', set: (k, v) => values.set(k, v), raw: (k) => values.get(k) || '' };
}

function issuerOver(answer, { settings = settingsOf() } = {}) {
  const store = createSettingsStore({ settings, core: () => ({}) });
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (answer instanceof Error) throw answer;
    return { ok: true, status: 200, text: async () => JSON.stringify(answer), headers: { get: () => null } };
  };
  const client = buildQontoClient({ sandbox: false, clientId: 'cid', clientSecret: 'sec', fetchImpl, retry: { maxAttempts: 1 } });
  const issuer = createQontoInvoiceIssuer({
    store: () => store, iban: () => 'FR7600000000000000000000000', withQontoImpl: (_opts, fn) => fn(client, 'at'),
  });
  return { issuer, store, calls };
}

test('qonto-online-payouts rule 14 — the production CSP frames self and blob: only, and still forbids objects', () => {
  const { directives } = buildHelmetOptions({ isProduction: true, httpsEnabled: false }).contentSecurityPolicy;
  assert.deepEqual(directives.frameSrc, ["'self'", 'blob:']);
  assert.deepEqual(directives.objectSrc, ["'none'"]);
  assert.deepEqual(directives.frameAncestors, ["'none'"]);
});

test('qonto-online-payouts rule 15 — the address is the organization slug and the stored invoice id; the slug is read once, then kept', async () => {
  const { issuer, store, calls } = issuerOver({ organization: { slug: 'acme-1234', bank_accounts: [] } });
  const url = await issuer.invoiceAppUrl('01a256d7-aaaa-bbbb-cccc-0123456789ab');
  assert.equal(url, 'https://app.qonto.com/organizations/acme-1234/receivable-invoices/01a256d7-aaaa-bbbb-cccc-0123456789ab');
  assert.equal(store.organizationSlug(), 'acme-1234');
  await issuer.invoiceAppUrl('other');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/v2\/organization$/);
});

test('qonto-online-payouts rule 15 — a response without slug falls back on the bank account slug prefix; reconnecting clears the slug', async () => {
  const { issuer, store } = issuerOver({ organization: { bank_accounts: [{ slug: 'acme-1234-bank-account-1' }] } });
  assert.match(await issuer.invoiceAppUrl('inv'), /\/organizations\/acme-1234\/receivable-invoices\/inv$/);
  store.storeQontoConnection({ connectionId: 'same', status: 'connected' });
  assert.equal(store.organizationSlug(), '', 'a new connection forgets it');
  store.storeOrganizationSlug('acme-1234');
  store.storeQontoConnection({ status: 'connected' });
  assert.equal(store.organizationSlug(), 'acme-1234', 'a status refresh keeps it');
  store.storeQontoTokens({ accessToken: '', refreshToken: '', expiresAt: '' });
  assert.equal(store.organizationSlug(), '', 'a disconnection forgets it');
});

test('qonto-online-payouts rule 16 — when the slug cannot be read nothing is guessed: the sentence is thrown, nothing stored', async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const unreachable = issuerOver(new Error('network down'));
    await assert.rejects(() => unreachable.issuer.invoiceAppUrl('inv'), (err) => err.code === 'ISSUER_APP_URL' && err.message === REFUSAL);
    assert.equal(unreachable.store.organizationSlug(), '');
    const nameless = issuerOver({ organization: { bank_accounts: [] } });
    await assert.rejects(() => nameless.issuer.invoiceAppUrl('inv'), (err) => err.code === 'ISSUER_APP_URL' && err.message === REFUSAL);
  } finally {
    console.error = quiet;
  }
});
