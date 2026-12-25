/**
 * The voucher's sale in the books (specs/gift-vouchers/gift-vouchers.md rules 43-44, specs/gift-vouchers/gift-voucher-campaigns.md rule 54): the plugin lists each voucher it sold as a sale made outside any
 * stay (`ctx.standaloneSales`), on the day it was collected, for its whole amount at the VAT rate (or rates) frozen on it. The journal books it as
 * HT + VAT; the stay that a voucher pays later books only what the card collected (mixed-method-payments rule 65), so the VAT of the
 * voucher's part is declared once, here.
 */

const rules = require('./voucherRules');

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A voucher is one sale per VAT rate its contents carry (specs/gift-vouchers/gift-voucher-campaigns.md rule 11): an amount voucher has one, a composed one a line per class it was priced
 * with. A voucher given away (« Offert », rule 41) is no sale.
 */
function salesOf(v, date) {
  // « Offert » is no sale (rule 41); a cash sale kept in the caisse interne is out of the books (online-sale-invoices rules 5, 7).
  if (v.paymentMethod === rules.OFFERED_METHOD || Number(v.internalCash) === 1) return [];
  // A voucher a promo code made free (paid 0 €) is no sale: books and VAT at 0 (specs/site/promo-codes.md rule 13).
  if (!(rules.paidCentsOf(v) > 0)) return [];
  const lines = rules.vatLinesOf(v);
  const invoiceNumber = v.invoiceState === 'issued' && v.invoiceNumber ? v.invoiceNumber : null;
  return lines.map((line) => ({
    key: lines.length === 1 ? `giftVoucher:${v.id}` : `giftVoucher:${v.id}:${line.ratePercent}`,
    // A voucher's payment link and its bank credit name its order (`sale:giftVoucher:<orderId>:<day>:link-<id>`).
    ...(v.orderId != null ? { creditKey: `giftVoucher:${v.orderId}` } : {}),
    date,
    totalCents: lines.length === 1 ? rules.paidCentsOf(v) : line.htCents + line.vatCents,
    booksCents: lines.length === 1 ? rules.paidCentsOf(v) : line.htCents + line.vatCents,
    cardCents: v.source === 'manual' && v.paymentMethod === 'card' ? (lines.length === 1 ? rules.paidCentsOf(v) : line.htCents + line.vatCents) : 0,
    label: `Bon cadeau ${v.number}`,
    client: { firstName: '', lastName: v.senderName || '' },
    vatRate: line.ratePercent,
    invoiceNumber,
  }));
}

/**
 * Rule 54 — the refund of a cancelled voucher: an avoir (`role: 'refund'`) dated the day the cancellation opened it, per VAT rate like the sale it takes back. A refund below the
 * voucher's amount is cut across the rates in proportion, the last one taking the rounding.
 */
function refundEntriesOf(v, refund, date) {
  if (Number(v.internalCash) === 1) return [];
  const lines = rules.vatLinesOf(v);
  const gross = lines.map((line) => line.htCents + line.vatCents);
  const total = gross.reduce((sum, cents) => sum + cents, 0);
  let given = 0;
  return lines.map((line, index) => {
    const last = index === lines.length - 1;
    const share = last ? refund.amountCents - given : Math.round((gross[index] * refund.amountCents) / total);
    given += share;
    return {
      key: lines.length === 1 ? `giftVoucher:${v.id}:refund` : `giftVoucher:${v.id}:refund:${line.ratePercent}`,
      date,
      totalCents: 0,
      booksCents: share,
      cardCents: 0,
      label: `Remboursement bon cadeau ${v.number}`,
      client: { firstName: '', lastName: v.senderName || '' },
      vatRate: line.ratePercent,
      invoiceNumber: null,
      role: 'refund',
    };
  }).filter((entry) => entry.booksCents > 0);
}

function createBooks({ vouchers, refunds }) {
  /** `{ from, to }` (Paris days, inclusive) → the sales in the shape `utils/standaloneSales.js` lists. */
  function salesBetween({ from, to }) {
    const since = new Date(Date.parse(`${from}T00:00:00Z`) - DAY_MS).toISOString();
    const before = new Date(Date.parse(`${to}T00:00:00Z`) + 2 * DAY_MS).toISOString();
    const sold = vouchers.issuedBetween({ since, before })
      .map((v) => ({ v, date: rules.parisDate(new Date(v.issuedAt)) }))
      .filter(({ date }) => date >= from && date <= to)
      .flatMap(({ v, date }) => salesOf(v, date));
    return [...sold, ...refundsBetween({ from, to }, { since, before })];
  }

  /** The avoirs of the refunds a cancellation opened in the window. */
  function refundsBetween({ from, to }, { since, before }) {
    return refunds.openedBetween({ since, before })
      .map((refund) => ({ refund, v: vouchers.find(refund.voucherId), date: rules.parisDate(new Date(refund.openedAt)) }))
      .filter(({ v, date }) => v && date >= from && date <= to)
      .flatMap(({ v, refund, date }) => refundEntriesOf(v, refund, date));
  }

  /**
   * specs/accounting/finance-internal-cash-and-plugin-activity.md rule 24, specs/accounting/online-sale-invoices.md rule 7 — the vouchers sold into the caisse interne, out of the
   * books: `{ voucherId, date, cents, label }` on the day collected, and the cash given back on the day a cancellation opened it (negative `cents`).
   */
  function internalCashBetween({ from, to }) {
    const since = new Date(Date.parse(`${from}T00:00:00Z`) - DAY_MS).toISOString();
    const before = new Date(Date.parse(`${to}T00:00:00Z`) + 2 * DAY_MS).toISOString();
    const sold = vouchers.issuedBetween({ since, before })
      .filter((v) => Number(v.internalCash) === 1)
      .map((v) => ({ voucherId: v.id, date: rules.parisDate(new Date(v.issuedAt)), cents: rules.paidCentsOf(v), label: `Bon cadeau ${v.number}` }));
    const givenBack = refunds.openedBetween({ since, before })
      .map((refund) => ({ refund, v: vouchers.find(refund.voucherId) }))
      .filter(({ v }) => v && Number(v.internalCash) === 1)
      .map(({ refund, v }) => ({ voucherId: v.id, date: rules.parisDate(new Date(refund.openedAt)), cents: -refund.amountCents, label: `Remboursement bon cadeau ${v.number}` }));
    return [...sold, ...givenBack].filter(({ date, cents }) => cents !== 0 && date >= from && date <= to);
  }

  return { salesBetween, internalCashBetween };
}

module.exports = { createBooks };
