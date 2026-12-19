// specs/accounting/sale-invoice-billing-address.md — the core's side: Qonto always gets a whole billing address (rule 7), the invoice mail never goes by itself
// (13), and a mail waits for its invoice at most the time it is given (12).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildQontoClient } = require('../domains/payments/utils/qonto/qontoClient');
const invoiceMail = require('../domains/emails/utils/invoiceMail');
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { OPERATOR_ACT_TEMPLATE_KEYS } = require('../domains/emails/utils/emailTemplateLocks');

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

test('rule 12 — a mail waits for its invoice at most the time given, and a failing invoice never rejects', async () => {
  const started = Date.now();
  await invoiceMail.settleWithin(new Promise(() => {}), 30);
  assert.ok(Date.now() - started < 1000);
  await invoiceMail.settleWithin(Promise.reject(new Error('Qonto down')), 1000);
  await invoiceMail.settleWithin(null, 1000);
});

test('rule 13 — the invoice template stays « manual » and locked: no invoice mail ever leaves by itself', () => {
  assert.equal(DEFAULT_TEMPLATES.find((t) => t.stableKey === 'outside_invoice').sendMode, 'manual');
  assert.equal(OPERATOR_ACT_TEMPLATE_KEYS.includes('outside_invoice'), true);
});

function mailerWith(over = {}) {
  const sent = [];
  const marked = [];
  const facts = {
    cancelled: false, number: 'F-2026-0007', amountCents: 7000, firstName: 'Camille', to: 'camille@example.test', lang: 'fr', saleLabel: 'bon cadeau BC-2026-0004', clientLabel: 'Camille', placeLabel: 'Bon', ficheUrl: '/bons-cadeaux', ...over,
  };
  const mailer = invoiceMail.createMailer({
    kind: 'voucher-invoice',
    label: 'Facture',
    sendTemplate: async (mail) => { sent.push(mail); return { sent: true }; },
    find: () => facts,
    pdf: async () => ({ bytes: Buffer.from('%PDF') }),
    markMailed: (id) => { marked.push(id); },
  });
  return { mailer, sent, marked, facts };
}

test('rule 13 — the mailer has no automatic send; « Envoyer par e-mail » records that the customer has the invoice', async () => {
  const a = mailerWith();
  assert.equal(a.mailer.sendAuto, undefined);
  assert.equal((await a.mailer.send(9, {})).status, 200);
  assert.deepEqual([a.sent.length, a.marked], [1, [9]]);
});
