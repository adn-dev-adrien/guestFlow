process.env.DB_PATH = ':memory:';
// specs/resources/outside-booking-client-record.md rule 24 and specs/accounting/online-sale-invoices.md rules 26-28 (loop 2 round 4 misc-e0) — « Envoyer par e-mail » of a bath
// invoice greets by the client's first name; a placeholder client (« Bénéficiaire du bon cadeau », « Client séance n° 12 ») has none, and the mail used to start « Bonjour Bénéficiaire » / « Bonjour Client ».
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { createInvoiceMail } = require('../invoiceMail');
const { testDb, insertRow } = require('../../../tests/testDb');

function mailer(client) {
  const db = testDb({ plugins: ['hourly-resources'] });
  insertRow(db, 'resources', { id: 1, name: 'Bain' });
  insertRow(db, 'clients', { id: 7, firstName: client.firstName, lastName: client.lastName, email: 'a@b.fr' });
  const raw = { id: 3, qontoInvoiceId: 'q', resourceId: 1, clientId: 7, date: '2027-02-02', invoiceNumber: 'F-1', invoiceTotal: 10 }; // date-literal-ok: a label, never compared with today
  const sent = [];
  const mail = createInvoiceMail({
    db, bookings: () => ({ rawById: () => raw, setInvoiceMailed: () => {} }), visits: null, invoicing: () => ({ invoicePdf: async () => ({ bytes: 'PDF' }) }), sendTemplate: async (message) => { sent.push(message); },
  });
  return async () => { assert.equal((await mail.send(3, {})).status, 200); return sent[0].vars('fr').vars.clientFirstName; };
}

test('rule 24 — a placeholder client is greeted by nobody', async () => {
  assert.equal(await mailer({ firstName: '', lastName: 'Bénéficiaire du bon cadeau' })(), '');
  assert.equal(await mailer({ firstName: '', lastName: 'Client séance n° 12' })(), '');
});

test('rule 24 — a real client keeps his first name, and one with a last name only is greeted by it', async () => {
  assert.equal(await mailer({ firstName: 'Léa', lastName: 'Martin' })(), 'Léa');
  assert.equal(await mailer({ firstName: '', lastName: 'Martin' })(), 'Martin');
});
