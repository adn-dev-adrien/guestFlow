/**
 * What the shop of the guest app holds of a client (specs/clients/client-purchases-and-merge.md rules 2-3, 17), declared with `ctx.clientPurchases`:
 * the orders placed on one of the client's stays, or on one of the sessions the client booked, as sub-lines of that stay or session. An order adds its lines to the
 * stay (its price moves) or to the session's sale: its amount is already in the parent's, so the line is shown but never added again (rule 6).
 * Orders have no client column, they follow their stay or session: nothing to move at a merge.
 */
const sdk = require('../sdk');

const { formatDateLong } = sdk.coreModule('dateFr');

const LIVE = ['confirmed', 'paid', 'delivered'];

function titleOf(order) {
  let lines = [];
  try { lines = JSON.parse(order.linesJson || '[]'); } catch { lines = []; }
  const first = lines.length > 0 && lines[0] && lines[0].title ? String(lines[0].title) : '';
  const more = lines.length > 1 ? ` +${lines.length - 1}` : '';
  return `Commande n° ${order.id}${first ? ` · ${first}${more}` : ''}`;
}

const SELECT = `SELECT o.id, o.reservationId, o.resourceBookingId, o.status, o.total, o.createdAt, o.linesJson FROM guest_orders o
  WHERE o.status IN ('confirmed', 'paid', 'delivered', 'cancelled') AND `;

function createClientPurchases(db) {
  // `keys` come from the core (the client's stays) and from the bath plugin's lines, which run first: this plugin never reads the bath plugin's table.
  const idsOf = (keys, prefix) => keys.filter((key) => key.startsWith(prefix)).map((key) => Number(key.slice(prefix.length))).filter(Number.isInteger);
  const ordersOn = (column, ids) => (ids.length === 0 ? [] : db.prepare(`${SELECT}o.${column} IN (${ids.map(() => '?').join(',')})`).all(...ids));
  return function purchases({ keys = [] }) {
    const orders = [...ordersOn('reservationId', idsOf(keys, 'reservation:')), ...ordersOn('resourceBookingId', idsOf(keys, 'resource-booking:'))];
    return orders.map((order) => ({
      key: `guest-order:${order.id}`,
      kind: 'order',
      kindLabel: 'Boutique',
      title: titleOf(order),
      date: String(order.createdAt).slice(0, 10),
      dateLabel: formatDateLong(String(order.createdAt).slice(0, 10)),
      amountCents: Math.round(Number(order.total || 0) * 100),
      status: LIVE.includes(order.status) ? null : 'cancelled',
      href: `/commandes-app?order=${order.id}`,
      parentRef: order.reservationId ? `reservation:${order.reservationId}` : `resource-booking:${order.resourceBookingId}`,
      parentIncludes: true,
    }));
  };
}

module.exports = { createClientPurchases };
