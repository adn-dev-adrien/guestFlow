/**
 * The orders to deliver inside an operator absence (specs/pricing/hourly-absences.md rule 16): those still to prepare
 * whose delivery time falls in [startAt, endAt), Paris wall clock. Read only: an order is never moved or cancelled.
 */

const { wallClock } = require('./serviceHours');

const pad = (n) => String(n).padStart(2, '0');
const hourText = (minutes) => `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${pad(minutes % 60)}` : ''}`;
const dayText = (date) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short',
}).format(new Date(`${date}T12:00:00Z`));

/** → `{ orders: [{ key, label, detail, url }] }` in delivery order. `bookingOf` names the guest of an outside session's order. */
function impactOf({ startAt, endAt }, { orders, bookingOf }) {
  const found = [];
  for (const order of orders.scheduledToDeliver()) {
    const at = wallClock(new Date(order.deliverAt));
    const moment = `${at.date}T${pad(Math.floor(at.minutes / 60))}:${pad(at.minutes % 60)}`;
    if (moment < startAt || moment >= endAt) continue;
    const booking = order.resourceBookingId ? bookingOf(order.resourceBookingId) : null;
    const guest = booking ? booking.firstName : [order.firstName, order.lastName].filter(Boolean).join(' ').trim();
    found.push({
      key: `order-${order.id}`,
      label: `${dayText(at.date)} ${hourText(at.minutes)} · ${guest || 'Client'}`,
      detail: `Commande n° ${order.id}`,
      url: `/commandes-app?order=${order.id}`,
      moment,
    });
  }
  found.sort((a, b) => a.moment.localeCompare(b.moment));
  return { orders: found.map(({ moment, ...item }) => item) };
}

module.exports = { impactOf };
