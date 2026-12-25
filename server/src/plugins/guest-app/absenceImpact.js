/**
 * The orders to deliver inside an operator absence (specs/pricing/hourly-absences.md rule 16): those still to prepare
 * whose delivery time falls in [startAt, endAt), Paris wall clock. Read only: an order is never moved or cancelled.
 */

const { wallClock, reopeningAfter } = require('./serviceHours');

const pad = (n) => String(n).padStart(2, '0');
const hourText = (minutes) => `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${pad(minutes % 60)}` : ''}`;
const dayText = (date) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short',
}).format(new Date(`${date}T12:00:00Z`));

const momentOf = (instant) => {
  const at = wallClock(new Date(instant));
  return `${at.date}T${pad(Math.floor(at.minutes / 60))}:${pad(at.minutes % 60)}`;
};

/** Every moment something of the order is brought: its delivery time, and each morning of its breakfast at the hour chosen. */
const momentsOf = (order) => [...new Set([
  ...(order.deliverAt ? [momentOf(order.deliverAt)] : []),
  ...order.breakfasts.flatMap((line) => (line.mornings || []).map((date) => `${date}T${line.time}`)),
])];

/**
 * → `{ orders: [{ key, label, detail, url }], effects: [string] }` in delivery order. `bookingOf` names the guest of an outside
 * session's order; `scheduleOf(day)` is the service schedule read from that day: the shop's line of the dialog says when it is
 * served again, the absence being entered counted in (specs/pricing/closures-absences-split.md rule 12).
 */
function impactOf({ startAt, endAt, excludeId = null }, { orders, bookingOf, scheduleOf }) {
  const found = [];
  for (const order of orders.scheduledToDeliver()) {
    const inside = momentsOf(order).filter((moment) => moment >= startAt && moment < endAt);
    if (!inside.length) continue;
    const booking = order.resourceBookingId ? bookingOf(order.resourceBookingId) : null;
    const guest = booking ? booking.firstName : [order.firstName, order.lastName].filter(Boolean).join(' ').trim();
    inside.forEach((moment, index) => found.push({
      key: `order-${order.id}${index ? `-${index}` : ''}`,
      label: `${dayText(moment.slice(0, 10))} ${hourText(Number(moment.slice(11, 13)) * 60 + Number(moment.slice(14, 16)))} · ${guest || 'Client'}`,
      detail: `Commande n° ${order.id}`,
      url: `/commandes-app?order=${order.id}`,
      moment,
    }));
  }
  found.sort((a, b) => a.moment.localeCompare(b.moment));
  const schedule = scheduleOf(startAt.slice(0, 10));
  const start = { date: startAt.slice(0, 10), minutes: Number(startAt.slice(11, 13)) * 60 + Number(startAt.slice(14, 16)) };
  const reopening = reopeningAfter(start, { ...schedule, absences: [...schedule.absences.filter((a) => a.id !== excludeId), { startAt, endAt }] });
  const shop = reopening ? [`Boutique : commandes acceptées, livrées à partir du ${dayText(reopening.date)} à ${hourText(reopening.minutes)}.`] : [];
  return { orders: found.map(({ moment, ...item }) => item), effects: shop };
}

module.exports = { impactOf };
