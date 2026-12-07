/**
 * The gift vouchers as a card of the Suivi financier (specs/accounting/finance-internal-cash-and-plugin-activity.md rules 23-25, `ctx.financeActivity`).
 * The revenue is the books' own: the exact sales and refund avoirs `books.salesBetween` lists for the journal (a voucher is a sale on the day it was
 * collected, at the VAT frozen on it; « Offert » is no sale), so the page and the accounting export never disagree. A voucher sold into the caisse
 * interne (specs/accounting/online-sale-invoices.md rule 7) is out of the books: it is the card's caisse, never its revenue (rule 24).
 */

const KEY = 'vouchers';
const NAME = 'Bons cadeaux';
const ORDER = 20;

const sdk = require('../sdk');

const { fromCentsRounded: euros } = sdk.coreModule('money');
const htOf = (cents, ratePercent) => {
  const { htFromTtc, rateToBasis } = sdk.coreModule('vat');
  return euros(htFromTtc(Math.round(Number(cents) || 0), rateToBasis(ratePercent)));
};
const voucherIdOf = (sale) => String(sale.key).split(':')[1];

/** `giftVoucher:<id>[:refund][:<rate>]` → the voucher the sale belongs to. */
function createFinanceActivity({ books, db }) {
  // « dont N utilisés pour une séance » — read through the vouchers' own uses (the session booked with the voucher), never through the bath's tables.
  const usedForASession = (ids) => {
    if (!ids.length) return 0;
    try {
      return db.prepare(`SELECT COUNT(DISTINCT voucherId) AS n FROM gift_voucher_uses WHERE state = 'booked' AND voucherId IN (${ids.map(() => '?').join(',')})`).get(...ids.map(Number)).n;
    } catch {
      return 0;
    }
  };

  return function financeActivity({ from, to }) {
    const sales = books.salesBetween({ from, to });
    const entries = sales.map((sale) => {
      const refund = sale.role === 'refund';
      const cents = refund ? -sale.booksCents : sale.booksCents;
      return {
        date: sale.date,
        revenue: euros(cents),
        revenueHt: refund ? -htOf(sale.booksCents, sale.vatRate) : htOf(cents, sale.vatRate),
        internalCash: 0,
        collected: euros(cents),
        toCollect: 0,
        ref: null,
        label: sale.label,
        nature: refund ? 'Remboursement d’un bon' : 'Bon vendu',
      };
    });
    const caisse = books.internalCashBetween({ from, to });
    caisse.forEach((movement) => entries.push({
      date: movement.date,
      revenue: 0,
      revenueHt: 0,
      internalCash: euros(movement.cents),
      collected: 0,
      toCollect: 0,
      ref: null,
      label: movement.label,
      nature: movement.cents < 0 ? 'Remboursement d’un bon' : 'Bon vendu',
    }));
    const soldIds = [...new Set([
      ...sales.filter((sale) => sale.role !== 'refund').map(voucherIdOf),
      ...caisse.filter((movement) => movement.cents > 0).map((movement) => String(movement.voucherId)),
    ])];
    const used = usedForASession(soldIds);
    const count = soldIds.length;
    return [{
      key: KEY,
      name: NAME,
      order: ORDER,
      entries,
      measure: {
        units: { value: count, label: count > 1 ? 'bons vendus' : 'bon vendu' },
        volume: null,
        occupancy: null,
        pricePerUnit: null,
        notes: used > 0 ? [`dont ${used} ${used > 1 ? 'utilisés' : 'utilisé'} pour une séance`] : [],
      },
      caption: count === 0 ? 'aucun bon vendu' : `${count} ${count > 1 ? 'bons vendus' : 'bon vendu'}`,
    }];
  };
}

module.exports = { createFinanceActivity, KEY, NAME };
