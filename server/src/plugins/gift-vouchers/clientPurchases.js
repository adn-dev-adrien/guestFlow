/**
 * The gift vouchers a client bought (specs/clients/client-purchases-and-merge.md rules 2, 17), declared with `ctx.clientPurchases`. An order carries the buyer's e-mail and no client id,
 * so the match is by e-mail, case-insensitive and trimmed, against the client's address and the addresses of the records merged into it (`emails`): a merge never loses a voucher.
 * Nothing to move at a merge, there is no client column.
 */
const { formatDateLong } = require('../../shared/dateFr');
const rules = require('./voucherRules');

function createClientPurchases(db) {
  return function purchases({ emails = [] }) {
    const wanted = [...new Set(emails.map((email) => String(email || '').trim().toLowerCase()).filter(Boolean))];
    if (wanted.length === 0) return [];
    let rows;
    try {
      rows = db.prepare(`
        SELECT o.id AS orderId, o.createdAt, o.amountCents, o.discountCents, o.recipientFirstName, o.recipientLastName, o.recipientName, v.id AS voucherId, v.cancelledAt
        FROM gift_voucher_orders o JOIN gift_vouchers v ON v.orderId = o.id
        WHERE o.state = 'issued' AND v.deletedAt IS NULL AND lower(trim(o.email)) IN (${wanted.map(() => '?').join(',')})
      `).all(...wanted);
    } catch (err) {
      if (/no such table/.test(String(err && err.message))) return [];
      throw err;
    }
    return rows.map((row) => {
      const recipient = [row.recipientFirstName, row.recipientLastName].map((part) => String(part || '').trim()).filter(Boolean).join(' ') || String(row.recipientName || '').trim();
      const date = String(row.createdAt).slice(0, 10);
      return {
        key: `gift-voucher:${row.voucherId}`,
        kind: 'voucher',
        kindLabel: 'Bon cadeau',
        title: recipient ? `Bon pour ${recipient}` : 'Bon cadeau',
        date,
        dateLabel: `acheté le ${formatDateLong(date)}`,
        amountCents: rules.paidCentsOf(row),
        status: row.cancelledAt ? 'cancelled' : null,
        href: `/bons-cadeaux?bon=${row.voucherId}`,
        parentRef: null,
        parentIncludes: false,
        note: 'rapproché par e-mail',
      };
    });
  };
}

module.exports = { createClientPurchases };
