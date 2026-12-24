/**
 * Standalone sales controller — HTTP face of `utils/standaloneSale.js` (specs/pricing/pricing-components.md §4.3, rules 53, 74).
 *
 *   POST /api/standalone-sales/quote   { lines, customer?, saleId?, payment? }                      priced, nothing written
 *   GET  /api/standalone-sales/vat-rates                                                              { classes: [{ vatClass, label, externalRate | null }] }
 *   GET  /api/standalone-sales/sellability?kind=option|resource&priceType=&showsPlanningCard=0|1&isCancellationInsurance=0|1   { sellable, code, reason } (rule 124: the draft of an article, judged by `outsideSale`)
 *   GET  /api/standalone-sales?day=    { day, sales: [{ id, ref, clientLabel, lines, totalCents, remainingCents, statusLabel, tone, refundObligations, soldDayLabel }], owed: [same], owedTitle }   « Ventes du jour »
 *                                      + the counter's documents with an open obligation, any day (`owed`, rule 41)
 *   PATCH /api/standalone-sales/:id/obligations/:oid  { status: 'settled' | 'cancelled' } → { document, sale, paymentLink }   (rule 41, « Marquer remboursé »)
 *   POST /api/standalone-sales/:id/payment-link  { email? } → { document, sale, paymentLink, link }   (outside-visit rules 39-40)
 *   DELETE /api/standalone-sales/:id/payment-link/:linkId → { document, paymentLink };  POST .../:linkId/email → { sent, recipientEmail }   (rules 41-42, on the click only)
 *   POST /api/standalone-sales         { lines, customer?, payment?, acceptedTotalCents? }          the sale; 409 PRICE_CHANGED when the price moved
 * `lines[i]` is `{ articleRef: 'option:<id>' | 'resource:<id>', quantity, offered? }`; `customer` is `{ name?, email?, registerAsClient? }`;
 * `payment` is `{ tenders, shortfall: { kind: 'due' } | null, paidAt? }` or absent (the reste stays to collect). Thin: parse, call the service, answer.
 */
const standaloneSale = require('../utils/standaloneSale');
const standaloneSaleLinks = require('../utils/standaloneSaleLinks');
const sales = require('../models/standaloneSalesModel');
const { euros } = require('../../pricing/utils/paymentTenders');
const articles = require('../../pricing/utils/pricing/articles');
const standaloneSalesControllerModel = require('../models/standaloneSalesControllerModel');

const answer = (res, result) => (result.status === 200 ? res.json((({ status, ...rest }) => rest)(result)) : res.status(result.status).json(result.body));
const parisDay = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

// `confirmed` is the payment's internal mark (a buyer confirmed the line before the operator un-sold it); a request body never carries it.
// The moment of an option line is set by the server from its session (specs/options/option-day-evening-prices.md §4.3), never read from a request.
const counterLines = (lines) => (Array.isArray(lines) ? lines.map((line) => (line && typeof line === 'object' ? { ...line, confirmed: undefined, moment: undefined } : line)) : lines);

// The counter's own words for a sale in the day's list (« Payée », « Reste 5,00 € », « Offerte », « Annulée »), the chip tone, and its lines in one sentence.
function saleRow(document) {
  const { totals } = document;
  let statusLabel = 'Payée';
  let tone = 'paid';
  if (document.document.status === 'cancelled') { statusLabel = 'Annulée'; tone = 'off'; } else if (totals.totalCents === 0) { statusLabel = 'Offerte'; tone = 'off'; } else if (totals.remainingCents > 0) { statusLabel = `Reste ${euros(totals.remainingCents)}`; tone = 'due'; }
  return {
    id: document.document.id,
    ref: document.document.ref,
    clientLabel: document.document.client.label,
    lines: document.lines.filter((line) => line.status !== 'cancelled').map((line) => `${line.label} × ${line.quantity}${line.offered ? ' (offerte)' : ''}`),
    totalCents: totals.totalCents,
    remainingCents: totals.remainingCents,
    statusLabel,
    tone,
    refundObligations: document.refundObligations.map(({ id, amountCents, label, detail }) => ({ id, amountCents, label, detail })),
    // Loop t1 UI-18 (rule 41 as amended V-4) — an « À rembourser » row may be of another day: it names its sale's Paris day.
    soldDayLabel: soldDayLabelOf(document.document.soldAt),
  };
}

function soldDayLabelOf(soldAt) {
  const date = soldAt ? new Date(String(soldAt).includes('T') ? soldAt : `${String(soldAt).replace(' ', 'T')}Z`) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit' }).formatToParts(date);
  const part = (type) => (parts.find((p) => p.type === type) || {}).value || '';
  return `Vente du ${part('day')}/${part('month')}`;
}

const withLink = (document) => ({ document, sale: saleRow(document), paymentLink: standaloneSaleLinks.linkOf(document.document.id) });

// Loop t1 UI-7 — the French name of each article VAT class, served with the classes so the article form lists the server's.
const VAT_CLASS_LABELS = Object.freeze({
  options: 'Options', resources: 'Ressources', drinks: 'Boissons', catering: 'Restauration',
});

module.exports = {
  // The external VAT rate of each class the catalogue offers (owner Q-C11): what the article form shows beside « Vendable hors séjour ».
  vatRates(req, res) {
    const rates = require('../../reservations/ports/settingsProvider').create(require('../../../database')).for('vat', {});
    const { ARTICLE_VAT_CLASSES } = require('../../pricing/utils/pricing/vat/settingsSchema');
    return res.json({
      classes: ARTICLE_VAT_CLASSES.map((vatClass) => ({
        vatClass, label: VAT_CLASS_LABELS[vatClass] || vatClass, externalRate: Number.isFinite(rates[`vat.rate.${vatClass}.external`]) ? rates[`vat.rate.${vatClass}.external`] : null,
      })),
    });
  },

  // Rule 124 — can the article being edited be sold with no stay? The editors ask before the save; the answer is `outsideSale`'s, nothing is computed there.
  sellability(req, res) {
    const { kind, priceType, showsPlanningCard, isCancellationInsurance } = req.query;
    if (kind !== 'option' && kind !== 'resource') return res.status(400).json({ error: 'Type d’article inconnu.', code: 'INVALID_KIND' });
    const on = (value) => (value === '1' || value === 'true' ? 1 : 0);
    const draft = {
      priceType: typeof priceType === 'string' && priceType ? priceType : 'per_stay', showsPlanningCard: on(showsPlanningCard), isCancellationInsurance: on(isCancellationInsurance),
    };
    return res.json(articles.outsideSale(articles.makeArticle(draft, { kind })));
  },

  // « Ventes du jour » (owner M4): the counter's sales of a Paris day, newest first.
  list(req, res) {
    const day = typeof req.query.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.day) ? req.query.day : parisDay(new Date());
    const rows = standaloneSalesControllerModel.listStandaloneSales(require('../../../database'), sales.counterOwnedSql('s'))
      .filter((row) => row.soldAt && parisDay(new Date(row.soldAt)) === day);
    // Rule 41 (V-4) — the counter's documents that still owe money back, whatever their day: « À rembourser » until the refund is made.
    const owed = sales.counterSalesOwing().map((id) => saleRow(standaloneSale.documentOf(id)));
    return res.json({ day, sales: rows.map((row) => saleRow(standaloneSale.documentOf(row.id))), owed, owedTitle: 'À rembourser' });
  },

  // The link block of a counter sale that is not written yet answers from its draft reste and the typed e-mail (rule 39).
  quote(req, res) {
    const body = req.body || {};
    const result = standaloneSale.quote({
      lines: counterLines(body.lines), customer: body.customer, saleId: body.saleId,
    });
    if (result.status !== 200) return answer(res, result);
    const email = (body.customer && body.customer.email) || '';
    return res.json({
      document: result.document,
      customer: result.customer,
      refusals: result.refusals,
      quoted: true,
      paymentLink: body.saleId ? standaloneSaleLinks.linkOf(Number(body.saleId)) : standaloneSaleLinks.draftLinkOf({ remainingCents: result.document.totals.remainingCents, email }),
    });
  },

  sell(req, res) {
    const body = req.body || {};
    const result = standaloneSale.sell({
      lines: counterLines(body.lines),
      customer: body.customer,
      payment: body.payment,
      acceptedTotalCents: body.acceptedTotalCents,
      saleId: body.saleId,
      version: body.version,
    }, { actor: req.user ? req.user.email || String(req.user.id) : null });
    if (result.status !== 200) return answer(res, result);
    return res.json(withLink(result.document));
  },

  // Rules 39-42 on a counter sale: the reste's link, minted on the click, withdrawn, e-mailed on the click only.
  async mintLink(req, res) {
    const body = req.body || {};
    if (body.email !== undefined && body.email !== null && typeof body.email !== 'string') return res.status(400).json({ error: 'Adresse e-mail invalide.', code: 'EMAIL_INVALID' });
    const result = await standaloneSaleLinks.mint(Number(req.params.id), { email: body.email || null });
    if (result.status !== 200) return res.status(result.status).json(result.body);
    return res.json({ ...withLink(result.document), link: result.link });
  },

  async withdrawLink(req, res) {
    const result = await standaloneSaleLinks.withdraw(Number(req.params.id), Number(req.params.linkId));
    if (result.status !== 200) return res.status(result.status).json(result.body);
    return res.json(withLink(result.document));
  },

  // specs/payments/cheque-planned-bank-date.md rule 31 — a cheque handed back on a cancelled sale.
  takeBackCheque(req, res) {
    const result = standaloneSale.takeBackCheque(Number(req.params.id), Number(req.params.paymentId), {
      actor: req.user ? req.user.email || String(req.user.id) : null,
    });
    if (result.status !== 200) return res.status(result.status).json(result.body);
    return res.json(withLink(result.document));
  },

  // Outside-visit rule 41 (end-review V-4): « Marquer remboursé » on a document's open obligation — the counter's and the visit's (admin only).
  closeObligation(req, res) {
    const result = standaloneSaleLinks.closeObligation(Number(req.params.id), Number(req.params.oid), String((req.body && req.body.status) || ''), {
      actor: req.user ? req.user.email || String(req.user.id) : null,
    });
    if (result.status !== 200) return res.status(result.status).json(result.body);
    return res.json(withLink(result.document));
  },

  async emailLink(req, res) {
    const result = await standaloneSaleLinks.emailLink(Number(req.params.id), Number(req.params.linkId));
    if (result.status !== 200) return res.status(result.status).json(result.body);
    return res.json({ sent: result.sent, recipientEmail: result.recipientEmail });
  },
};
