// specs/accounting/sale-invoice-billing-address.md — the core's side: Qonto always gets a whole billing address (rule 7), an address refusal is a plain refusal (8), the invoice mail goes to the
// customer by itself once, only when its template sends by itself (11-14), and a mail waits for its invoice at most the time it is given (12).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildQontoClient } = require('../domains/payments/utils/qonto/qontoClient');
const invoiceMail = require('../domains/emails/utils/invoiceMail');
const templates = require('../domains/emails/models/emailTemplatesModel');
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { stableKeyAutoSends } = require('../domains/emails/utils/autoSendPolicy');
const { OPERATOR_ACT_TEMPLATE_KEYS } = require('../domains/emails/utils/emailTemplateLocks');
const { createQontoInvoiceIssuer } = require('../plugins/online-payment/invoiceIssuer');

function clientCalls() {
  const bodies = [];
  const fetchImpl = async (url, opts = {}) => {
    if (url.endsWith('/v2/clients')) bodies.push(JSON.parse(opts.body));
    return { ok: true, status: 200, text: async () => JSON.stringify({ client: { id: 'cl_1' } }), headers: { get: () => null } };
  };
  const client = buildQontoClient({ sandbox: false, clientId: 'cid', clientSecret: 'sec', fetchImpl, retry: { maxAttempts: 1 } });
  return { client, bodies };
}

test('rule 7 — the client is created with a whole address: « . » for every missing field or spaces, FR by default, « . » for a missing last name; a whole address is sent as it is', async () => {
  const { client, bodies } = clientCalls();
  await client.createIndividualClient({ accessToken: 't', lastName: '', street: '', postcode: undefined, city: '   ' });
  await client.createIndividualClient({ accessToken: 't', firstName: 'Ana', lastName: 'Lune', street: '3 rue des Lilas', postcode: '', city: 'Privas', countryCode: 'BE' });
  await client.createIndividualClient({ accessToken: 't', firstName: 'Ana', lastName: 'Lune', street: '3 rue des Lilas', postcode: '07000', city: 'Privas' });
  assert.deepEqual([bodies[0].first_name, bodies[0].last_name], ['.', '.']);
  assert.deepEqual(bodies[0].billing_address, {
    street_address: '.', zip_code: '.', city: '.', country_code: 'FR',
  });
  assert.deepEqual(bodies[1].billing_address, {
    street_address: '3 rue des Lilas', zip_code: '.', city: 'Privas', country_code: 'BE',
  });
  assert.deepEqual(bodies[2].billing_address, {
    street_address: '3 rue des Lilas', zip_code: '07000', city: 'Privas', country_code: 'FR',
  });
});

test('rule 8 — a 422 about the address is ISSUER_REFUSED with Qonto\'s message, never a state of its own', async () => {
  const refusing = async () => ({ ok: false, status: 422, text: async () => JSON.stringify({ errors: [{ detail: 'billing_address must have a value' }] }), headers: { get: () => null } });
  const client = buildQontoClient({ sandbox: false, clientId: 'cid', clientSecret: 'sec', fetchImpl: refusing, retry: { maxAttempts: 1 } });
  const issuer = createQontoInvoiceIssuer({ store: () => ({ qontoConnected: () => true }), iban: () => 'FR76', withQontoImpl: (_o, fn) => fn(client, 'at') });
  const { error, warn } = console;
  console.error = () => {}; console.warn = () => {};
  try {
    await assert.rejects(() => issuer.issue({
      idempotencyKey: 'k', client: { firstName: '', lastName: '', clientId: null }, issueDate: '2026-12-12', performanceDate: '2026-12-12', items: [{ title: 'Bon', amountCents: 7000, vatRate: 20 }], discount: null, expectedTotalCents: 7000, paid: true,
    }), (err) => err.code === 'ISSUER_REFUSED' && /billing_address/.test(err.message));
  } finally {
    console.error = error; console.warn = warn;
  }
});

test('rule 12 — a mail waits for its invoice at most the time given, and a failing invoice never rejects', async () => {
  const started = Date.now();
  await invoiceMail.settleWithin(new Promise(() => {}), 30);
  assert.ok(Date.now() - started < 1000);
  await invoiceMail.settleWithin(Promise.reject(new Error('Qonto down')), 1000);
  await invoiceMail.settleWithin(null, 1000);
});

test('rule 13 — the invoice template ships « auto » and is no longer an operator-act template (its mode is the operator\'s to change)', () => {
  assert.equal(DEFAULT_TEMPLATES.find((t) => t.stableKey === 'outside_invoice').sendMode, 'auto');
  assert.equal(OPERATOR_ACT_TEMPLATE_KEYS.includes('outside_invoice'), false);
});

function mailerWith(over = {}) {
  const sent = [];
  const marked = [];
  const facts = {
    cancelled: false, mailed: false, number: 'F-2026-0007', amountCents: 7000, firstName: 'Camille', to: 'camille@example.test', lang: 'fr', saleLabel: 'bon cadeau BC-2026-0004', clientLabel: 'Camille', placeLabel: 'Bon', ficheUrl: '/bons-cadeaux', ...over,
  };
  const mailer = invoiceMail.createMailer({
    kind: 'voucher-invoice',
    label: 'Facture',
    sendTemplate: async (mail) => { sent.push(mail); return { sent: true }; },
    find: () => facts,
    pdf: async () => ({ bytes: Buffer.from('%PDF') }),
    markMailed: (id) => { marked.push(id); facts.mailed = true; },
  });
  return { mailer, sent, marked, facts };
}

const setMode = (sendMode) => { const row = templates.findByStableKey('outside_invoice'); templates.update(row.id, { sendMode }); };

test('rules 13-14 — an invoice issued later goes to the customer once when the template is « auto »; « manual » sends nothing; no address sends nothing; never twice', async () => {
  const row = templates.findByStableKey('outside_invoice');
  try {
    setMode('auto');
    const a = mailerWith();
    assert.deepEqual(await a.mailer.sendAuto(9), { sent: true });
    assert.deepEqual([a.sent.length, a.marked], [1, [9]]);
    assert.deepEqual(await a.mailer.sendAuto(9), { skipped: 'already-mailed' });
    assert.equal(a.sent.length, 1, 'once per sale');
    const noAddress = mailerWith({ to: '' });
    assert.deepEqual(await noAddress.mailer.sendAuto(9), { skipped: 'no-address' });
    assert.equal(noAddress.sent.length, 0);
    assert.deepEqual(await mailerWith({ cancelled: true }).mailer.sendAuto(9), { skipped: 'no-invoice' });
    setMode('manual');
    const m = mailerWith();
    assert.deepEqual(await m.mailer.sendAuto(9), { skipped: 'manual' });
    assert.equal(m.sent.length, 0, 'the template\'s send mode is never bypassed');
    assert.equal(stableKeyAutoSends(templates, 'outside_invoice'), false);
  } finally {
    templates.update(row.id, { sendMode: row.sendMode });
  }
});

test('rule 13 — the operator\'s « Envoyer par mail » also records that the customer has the invoice, so nothing follows it', async () => {
  const row = templates.findByStableKey('outside_invoice');
  try {
    setMode('auto');
    const a = mailerWith();
    assert.equal((await a.mailer.send(9, {})).status, 200);
    assert.deepEqual(a.marked, [9]);
    assert.deepEqual(await a.mailer.sendAuto(9), { skipped: 'already-mailed' });
  } finally {
    templates.update(row.id, { sendMode: row.sendMode });
  }
});
