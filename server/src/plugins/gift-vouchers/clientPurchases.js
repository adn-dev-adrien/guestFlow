/**
 * The gift vouchers a client bought (specs/clients/client-purchases-and-merge.md rules 2, 17), declared with `ctx.clientPurchases`. An order carries the buyer's e-mail and no client id,
 * so the match is by e-mail, case-insensitive and trimmed, against the client's address and the addresses of the records merged into it (`emails`): a merge never loses a voucher.
 * Nothing to move at a merge, there is no client column. A voucher spent on a session of the client's own list (`keys`, rule 2) is not a second sale of the same euros: its line hangs under that session,
 * included in its price, labelled « Bon cadeau utilisé »; a voucher unused, or spent by someone else, stays a line of its own.
 */
const sdk = require('../sdk');

const { formatDateLong } = sdk.coreModule('dateFr');
const rules = require('./voucherRules');

function createClientPurchases(db) {
  return function purchases({ emails = [], keys = [] }) {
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
    const useOf = db.prepare('SELECT bookingId FROM gift_voucher_uses WHERE voucherId = ? AND bookingId IS NOT NULL ORDER BY id');
    return rows.map((row) => {
      const spentOn = useOf.all(row.voucherId).map((use) => `resource-booking:${use.bookingId}`).find((key) => keys.includes(key)) || null;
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
        parentRef: spentOn,
        parentIncludes: Boolean(spentOn),
        includedLabel: spentOn ? 'Bon cadeau utilisé' : null,
        note: 'rapproché par e-mail',
      };
    });
  };
}

module.exports = { createClientPurchases };
