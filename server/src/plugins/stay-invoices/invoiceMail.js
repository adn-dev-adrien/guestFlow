/**
 * The e-mail of a stay invoice (specs/accounting/stay-invoices.md rules 13-14): the template `stay_invoice` sent by GuestFlow with Qonto's PDF attached, recorded in the
 * e-mail history (kind `stay-invoice`) and sent again from there. « Envoyer par e-mail » on the fiche sends it again by hand, whatever the state. This file states the facts;
 * the core's `invoiceMail` does the rest.
 */

const sdk = require('../sdk');

const KIND = 'stay-invoice';

function createStayInvoiceMail({ model, invoicing, sendTemplate }) {
  function find(id) {
    const row = model.find(Number(id));
    if (!row || !row.qontoInvoiceId) return null;
    const stay = invoicing.stayRow(row.reservationId);
    if (!stay) return null;
    const client = invoicing.clientOf(stay);
    const label = `${stay.reservationNumber || stay.id} · ${invoicing.propertyName(stay)}`;
    return {
      cancelled: row.state === 'cancelled',
      number: row.number,
      amountCents: row.amountCents,
      firstName: String(client.firstName || '').trim(),
      to: String(client.email || '').trim(),
      lang: client.emailLanguage === 'en' ? 'en' : 'fr',
      saleLabel: (lang) => `${lang === 'en' ? 'your stay' : 'votre séjour'} ${label}`,
      clientLabel: `${client.firstName || ''} ${client.lastName || ''}`.trim(),
      placeLabel: `Séjour ${stay.reservationNumber || stay.id}`,
      ficheUrl: `/reservations/${stay.id}`,
    };
  }

  return sdk.coreModule('invoiceMail').createMailer({
    kind: KIND, label: 'Facture', stableKey: 'stay_invoice', sendTemplate, find, pdf: (id) => invoicing.pdfOf(model.find(Number(id))),
    markMailed: (id) => { if (!model.find(Number(id)).mailedAt) model.set(Number(id), { mailedAt: new Date().toISOString() }); },
  });
}

module.exports = { createStayInvoiceMail, KIND };
