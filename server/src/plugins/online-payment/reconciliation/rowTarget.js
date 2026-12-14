/**
 * Rules 5-9 of specs/accounting/reconciliation-row-opens-fiche.md — what a reconciliation row opens and the number it shows, named by the
 * server so the client never builds a path: `{ opens, number }`, each possibly null.
 *   - a stay            → `/reservations/<id>`, its reservation number;
 *   - a passage (sale from a resource booking, or a website session paid by link) → `/passages/<bookingId>`, the session date `dd/mm`;
 *   - a gift voucher    → `/bons-cadeaux?bon=<id>`, the sale date `dd/mm`;
 *   - any other sale    → nothing to open, the sale date `dd/mm` when known.
 */

const { day } = require('./dates');

/** `2026-12-23` → `23/12` (null when not a day). */
function shortDate(value) {
  const d = day(value);
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : null;
}

function createRowTarget(db) {
  const safe = (sql) => {
    try { return db.prepare(sql); } catch { return null; }
  };
  const originOf = safe('SELECT originRef FROM standalone_sales WHERE id = ?');
  const bookingDateOf = safe('SELECT date FROM resource_bookings WHERE id = ?');
  const orderOf = safe('SELECT bookingId, date FROM resource_session_orders WHERE ref = ?');

  const passage = (bookingId, fallbackDate) => {
    const booking = bookingDateOf ? bookingDateOf.get(Number(bookingId)) : null;
    return { opens: `/passages/${Number(bookingId)}`, number: shortDate(booking ? booking.date : fallbackDate) };
  };

  /** The target of a sale named by its key (`standalone:<id>:<day>`, `outsideSession:<ref>:<day>`, `giftVoucher:<id>…`, `resource-booking:<id>`). */
  function ofSale(saleKey, saleDate) {
    const parts = String(saleKey || '').split(':');
    const date = shortDate(saleDate) || shortDate(parts.find((p) => /^\d{4}-\d{2}-\d{2}$/.test(p)));
    if (parts[0] === 'giftVoucher' && /^\d+$/.test(parts[1] || '')) return { opens: `/bons-cadeaux?bon=${Number(parts[1])}`, number: date };
    if (parts[0] === 'resource-booking' && /^\d+$/.test(parts[1] || '')) return passage(parts[1], saleDate);
    if (parts[0] === 'standalone' && /^\d+$/.test(parts[1] || '') && originOf) {
      const row = originOf.get(Number(parts[1]));
      const booking = /^resource-booking:(\d+)$/.exec(String((row && row.originRef) || ''));
      if (booking) return passage(booking[1], saleDate);
    }
    if (parts[0] === 'outsideSession' && parts[1] && orderOf) {
      const order = orderOf.get(parts[1]);
      if (order && order.bookingId) return passage(order.bookingId, order.date);
    }
    return { opens: null, number: date };
  }

  /** The `{ opens, number }` of a receipt's reservation brief (a stay, or a sale outside a stay). */
  function ofBrief(brief) {
    if (brief.saleKey) return ofSale(brief.saleKey, brief.saleDate);
    return { opens: brief.id ? `/reservations/${brief.id}` : null, number: brief.reservationNumber || null };
  }

  return { ofBrief, ofSale };
}

module.exports = { createRowTarget, shortDate };
