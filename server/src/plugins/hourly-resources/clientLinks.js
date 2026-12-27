/**
 * What the bath holds of a client (specs/clients/client-purchases-and-merge.md rules 2-3, 12, 17), declared with `ctx.clientPurchases` and `ctx.clientMerge`.
 *
 * `purchases({ clientId })` → the sessions the client booked: one line per session outside a stay (the money side, if a sale exists, is folded into it by the core through
 * the key `resource-booking:<id>`), and a sub-line under the stay for a session that is part of a stay's price. `merge({ fromId, toId })` moves `resource_bookings.clientId`;
 * the booking's own `clientName`, `clientPhone` and `qontoClientId` snapshots stay as they were issued (rule 13).
 */
const sdk = require('../sdk');

const { formatDateLong } = sdk.coreModule('dateFr');
const { hasTable } = require('./migrations');

const timeLabel = (time) => {
  const [hours, minutes] = String(time || '').split(':').map(Number);
  if (!Number.isFinite(hours)) return '';
  return minutes ? `${hours} h ${String(minutes).padStart(2, '0')}` : `${hours} h`;
};

function createClientLinks(db) {
  function purchases({ clientId }) {
    if (!hasTable(db, 'resource_bookings')) return [];
    const rows = db.prepare(`
      SELECT rb.id, rb.reservationId, rb.date, rb.startTime, rb.totalPrice, rb.noShowAt, r.name AS resourceName
      FROM resource_bookings rb LEFT JOIN read_resources r ON r.id = rb.resourceId
      WHERE rb.clientId = @clientId OR rb.reservationId IN (SELECT id FROM read_reservations WHERE clientId = @clientId AND kind IN ('reservation', 'cancelled'))
    `).all({ clientId: Number(clientId) });
    return rows.map((row) => ({
      key: `resource-booking:${row.id}`,
      kind: 'bath',
      kindLabel: 'Séance',
      title: row.resourceName || 'Séance',
      date: row.date,
      dateLabel: [formatDateLong(row.date), timeLabel(row.startTime)].filter(Boolean).join(' · '),
      amountCents: Math.round(Number(row.totalPrice || 0) * 100),
      status: row.noShowAt ? 'noShow' : null,
      href: row.reservationId ? `/reservations/${row.reservationId}` : `/passages/${row.id}`,
      parentRef: row.reservationId ? `reservation:${row.reservationId}` : null,
      parentIncludes: Boolean(row.reservationId),
    }));
  }

  function merge({ fromId, toId }) {
    if (!hasTable(db, 'resource_bookings')) return { moved: {} };
    const changes = db.prepare('UPDATE resource_bookings SET clientId = ? WHERE clientId = ?').run(Number(toId), Number(fromId)).changes;
    return { moved: { Séances: changes } };
  }

  return { purchases, merge };
}

module.exports = { createClientLinks };
