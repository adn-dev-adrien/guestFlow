/**
 * What a paid link does to an order (specs/gift-vouchers/gift-vouchers.md rule 17): the plugin's side of `ctx.paymentBasket`, called by the
 * core when the bank — never the visitor's browser — says the link is paid. It issues the voucher in one transaction and
 * starts the receipt; it is idempotent on the link, and money it cannot honour is flagged « à rembourser » rather than lost.
 */

const sdk = require('../sdk');
const rules = require('./voucherRules');
const { activityOfCampaign } = require('./offerService');
const { soldNotice } = require('./voucherNotices');

const SOURCE = 'giftVoucher';
// Sale-invoice-billing-address rule 12 — the voucher's mail waits this long for its invoice, no longer.
const INVOICE_WAIT_MS = 30 * 1000;
// The remainder of a session a recipient books with a voucher (specs/gift-vouchers/gift-voucher-campaigns.md rule 29): its own basket, its own paid effect.
const USE_SOURCE = 'giftVoucherUse';

/** Money the plugin keeps nothing for: the core flags it « à rembourser » on the link (`ctx.paymentBasket`). */
function unhonoured(reason) {
  const outcome = { reason };
  outcome.refundOwed = true;
  return outcome;
}

function createOrderPaid({
  orders, movements, issuance, receipt, terms, vouchers, campaigns, notify = () => {}, invoicing = null, invoiceWaitMs = INVOICE_WAIT_MS, invoiceEveryMs = undefined,
}) {
  /**
   * Rule 37 — a payment link sent by the operator carries the terms in its mail and its page: paying accepts them, and the acceptance is recorded now, channel « lien de paiement ».
   * An order of the site recorded its own when it was placed.
   */
  function recordLinkAcceptance(order) {
    if (order.createdBy === 'public') return;
    const activity = activityOfCampaign(rules.contentsOf(order));
    const current = terms.current(activity);
    if (!current) return;
    terms.accept({
      activity, versionId: current.id, subjectType: 'voucherOrder', subjectRef: order.id, channel: 'payment-link',
    });
  }

  /** Rule 23 — a voucher a customer paid for, on the website or through a link the team sent: told to the operator. A voucher the team issues itself never comes through here. */
  function announce(voucherId) {
    const voucher = vouchers.find(voucherId);
    if (!voucher) return;
    const campaign = voucher.campaignId ? campaigns.find(voucher.campaignId) : null;
    notify(soldNotice({ voucher, title: rules.contentsOf(voucher).title || (campaign && campaign.title) || 'Bon cadeau' }));
  }

  /**
   * What follows a voucher's issue whatever paid for it: the operator is told, the invoice is issued (online-sale-invoices rule 6 — never able to fail the payment, the hourly job retries), then the receipt
   * leaves with the invoice when it is there within the wait (sale-invoice-billing-address rule 12). A voucher a promo code made free (specs/site/promo-codes.md rule 13) has no invoice and goes straight on.
   */
  function afterIssued(voucherId) {
    announce(voucherId);
    const invoiced = invoicing
      ? sdk.coreModule('invoiceMail').waitForFile(invoicing.issueAtSale(voucherId), () => invoicing.invoiceFile(voucherId), invoiceWaitMs, invoiceEveryMs)
      : Promise.resolve();
    receipt.deliverReceipt(voucherId, { after: invoiced }).catch(() => {});
  }

  /** `{ ref, linkId, amountCents }` → `{ effect }`, or `{ refundOwed, reason }`. */
  function paid({ ref, linkId, amountCents }) {
    const order = orders.find(ref);
    if (!order) return unhonoured('commande de bon cadeau introuvable');
    const idempotencyKey = `issue:link:${linkId}`;
    if (movements.byKey(idempotencyKey)) return { effect: 'voucher-already-issued' };
    if (order.state === 'issued') return unhonoured('bon cadeau déjà émis par un autre paiement');
    if (Number(amountCents) !== rules.paidCentsOf(order)) return unhonoured('montant payé différent de celui du bon cadeau');
    const issued = issuance.issue({ orderId: order.id, actor: 'public', idempotencyKey });
    recordLinkAcceptance(order);
    afterIssued(issued.voucherId);
    return { effect: 'voucher-issued' };
  }
  paid.afterIssued = afterIssued;
  return paid;
}

module.exports = { createOrderPaid, SOURCE, USE_SOURCE };
