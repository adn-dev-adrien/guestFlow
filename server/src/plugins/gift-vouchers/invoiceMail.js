/**
 * « Envoyer par mail » of a gift voucher's invoice (specs/accounting/online-sale-invoices.md rules 26-28, sale-invoice-billing-address rule 13): the template `outside_invoice` to the buyer, Qonto's PDF attached,
 * traced in the outside-stay mail history (kind `voucher-invoice`) and sent again from there. This file states the facts; the core's `invoiceMail` does the rest.
 */

const sdk = require('../sdk');
const rules = require('./voucherRules');

const KIND = 'voucher-invoice';

function createVoucherInvoiceMail({ vouchers, campaigns, invoicing, sendTemplate }) {
  function find(id) {
    const v = vouchers.find(Number(id));
    if (!v || !v.qontoInvoiceId) return null;
    const campaign = v.campaignId ? campaigns.find(v.campaignId) : null;
    const title = rules.contentsOf(v).title || (campaign && (campaign.title || campaign.name)) || '';
    const buyer = String(v.senderName || '').trim();
    return {
      cancelled: v.invoiceState === 'cancelled',
      mailed: Boolean(v.invoiceMailedAt),
      number: v.invoiceNumber,
      amountCents: rules.paidCentsOf(v),
      firstName: buyer.split(/\s+/)[0] || '',
      to: v.email || '',
      lang: v.language === 'en' ? 'en' : 'fr',
      saleLabel: (lang) => `${lang === 'en' ? 'gift voucher' : 'bon cadeau'} ${v.number}${title ? ` · ${title}` : ''}`,
      clientLabel: buyer,
      placeLabel: `Bon cadeau ${v.number}`,
      ficheUrl: '/bons-cadeaux',
    };
  }

  return sdk.coreModule('invoiceMail').createMailer({
    kind: KIND, label: 'Facture', sendTemplate, find, pdf: (id) => invoicing.invoicePdf(Number(id)), markMailed: (id) => vouchers.setInvoiceMailed(Number(id), new Date().toISOString()),
  });
}

module.exports = { createVoucherInvoiceMail, KIND };
