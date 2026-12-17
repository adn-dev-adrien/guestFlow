/**
 * « Envoyer par mail » of a bath booking's invoice (specs/accounting/online-sale-invoices.md rules 26-28): the template `outside_invoice` sent by GuestFlow with Qonto's PDF
 * attached, recorded in the outside-stay mail history (kind `bath-invoice`) and sent again from there. This file states the facts; the core's `invoiceMail` does the rest.
 */

const sdk = require('../sdk');
const { frDate } = require('./sessionFacts');
const { isPlaceholderName } = require('./clientNames');

const KIND = 'bath-invoice';

function createInvoiceMail({
  db, bookings, visits, invoicing, sendTemplate,
}) {
  const orderOf = (bookingId) => (db.prepare("SELECT firstName, lastName, email, language FROM resource_session_orders WHERE bookingId = ? AND state = 'booked'").get(bookingId)) || null;

  // What the mail says of the invoice and who gets it: the booking's own customer, prefilled and editable.
  function find(id) {
    const raw = bookings().rawById(Number(id));
    if (!raw || !raw.qontoInvoiceId) return null;
    const resource = db.prepare('SELECT name FROM read_resources WHERE id = ?').get(raw.resourceId);
    const order = orderOf(raw.id);
    const document = raw.saleRef && visits ? visits().documentOf(raw) : null;
    const client = raw.clientId ? db.prepare('SELECT firstName, lastName, email FROM read_clients WHERE id = ?').get(raw.clientId) : null;
    const fullName = (client && `${client.firstName || ''} ${client.lastName || ''}`.trim()) || (document && document.document.customerName) || '';
    const resourceName = (resource && resource.name) || 'Séance';
    return {
      cancelled: Boolean(raw.invoiceCancelledAt),
      mailed: Boolean(raw.invoiceMailedAt),
      number: raw.invoiceNumber,
      amountCents: Math.round(Number(raw.invoiceTotal || 0) * 100),
      // A stored placeholder name (clientNames.isPlaceholderName) greets nobody.
      firstName: (order && order.firstName) || (client && client.firstName) || (isPlaceholderName(fullName) ? '' : fullName.split(/\s+/)[0]) || '',
      to: (order && order.email) || (document && document.document.customerEmail) || (client && client.email) || '',
      lang: order && order.language === 'en' ? 'en' : 'fr',
      saleLabel: (lang) => (lang === 'en' ? `${resourceName} session on ${frDate(raw.date)}` : `${resourceName} du ${frDate(raw.date)}`),
      clientLabel: fullName,
      placeLabel: `Passage du ${frDate(raw.date)}`,
      ficheUrl: `/passages/${raw.id}`,
      saleId: document ? Number(String(raw.saleRef).replace('standalone:', '')) : null,
    };
  }

  return sdk.coreModule('invoiceMail').createMailer({
    kind: KIND, label: 'Facture', sendTemplate, find, pdf: (id) => invoicing().invoicePdf(Number(id)),
    markMailed: (id) => bookings().setInvoiceMailed(Number(id), new Date().toISOString()),
  });
}

module.exports = { createInvoiceMail, KIND };
