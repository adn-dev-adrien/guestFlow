/**
 * What is already booked that an operator absence would refuse today (specs/pricing/hourly-absences.md rule 16): the stay
 * sessions and the outside bookings, judged like a customer's new choice (rules 5-6). Read only: nothing is cancelled.
 */

const sdk = require('../sdk');
const occupancyModel = require('./occupancyModel');
const { absenceRefuses, isWarmAt, toAbsenceRanges, toAbsMinutes } = require('./availability');
const { isPlaceholderName } = require('./clientNames');

const { formatTimeShort } = sdk.coreModule('dateFr');

// A cold session starting after the absence may still have to be lit inside it.
const DAYS_AFTER = 2;

const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dayText = (date) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short',
}).format(new Date(`${date}T12:00:00Z`));
const hourText = (time) => {
  const [h, m] = time.split(':');
  return m === '00' ? `${Number(h)} h` : `${Number(h)} h ${m}`;
};
const nameOf = (row) => {
  const last = row && !isPlaceholderName(row.lastName) ? row.lastName : '';
  return [row && row.firstName, last].filter(Boolean).join(' ').trim() || 'Client';
};

function createAbsenceImpact(database) {
  const occupancy = occupancyModel.create(database);

  /** The resources something is booked on between two days. */
  function bookedResources(from, to) {
    return database.prepare(`
      SELECT id, name, heatUpMinutes, heatRetentionMinutes FROM read_resources
       WHERE id IN (SELECT resourceId FROM resource_bookings WHERE date >= @from AND date <= @to)
          OR id IN (SELECT resourceId FROM read_reservation_resources WHERE sessions IS NOT NULL AND TRIM(sessions) != '')
    `).all({ from, to });
  }

  const guestOfStay = (id) => database.prepare('SELECT c.firstName, c.lastName FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId WHERE r.id = ?').get(id);
  const guestOfBooking = (id) => database.prepare('SELECT c.firstName, c.lastName FROM resource_bookings b LEFT JOIN read_clients c ON c.id = b.clientId WHERE b.id = ?').get(id);

  /**
   * specs/pricing/closures-absences-split.md rule 12 — one line per resource sold by the hour: no session starts from the absence's start until its end
   * plus that resource's heat-up (a cold session lit inside the absence is refused too), under the resource's own name. `[]` without any.
   */
  function sessionEffects({ startAt, endAt }) {
    const at = (moment) => `${dayText(moment.slice(0, 10))} ${hourText(moment.slice(11, 16))}`;
    return database.prepare("SELECT name, heatUpMinutes AS heat FROM read_resources WHERE priceType = 'per_hour' ORDER BY name, id").all().map((resource) => {
      const heatUp = Number(resource.heat) || 0;
      const until = new Date(Date.parse(`${endAt}:00Z`) + heatUp * 60000).toISOString().slice(0, 16);
      const hours = heatUp % 60 ? `${Math.floor(heatUp / 60)} h ${String(heatUp % 60).padStart(2, '0')}` : `${heatUp / 60} h`;
      return `${resource.name} : aucune séance qui commence entre ${at(startAt)} et ${at(until)}${heatUp ? ` (chauffe de ${hours} comprise)` : ''}.`;
    });
  }

  /** → `{ sessions: [{ key, label, detail, url }], effects: [string] }`, in time order. */
  function impactOf({ startAt, endAt }) {
    const ranges = toAbsenceRanges([{ startAt, endAt }]);
    const from = startAt.slice(0, 10);
    const to = addDays(endAt.slice(0, 10), DAYS_AFTER);
    const found = [];
    for (const resource of bookedResources(from, to)) {
      // The day before warms the first one up (the heat retention crosses midnight).
      const uses = occupancy.listRange({ resourceId: resource.id, from: addDays(from, -1), to }).filter((u) => u.kind !== 'hold');
      const spans = uses.map((u) => ({ ...u, from: toAbsMinutes(u.date, u.start), until: toAbsMinutes(u.date, u.end) }))
        .filter((u) => Number.isFinite(u.from) && Number.isFinite(u.until));
      for (const use of spans) {
        if (use.date < from) continue;
        const others = spans.filter((o) => o !== use).map((o) => ({ start: o.from, end: o.until }));
        const refused = absenceRefuses({
          ranges, start: use.from, end: use.until, heatUp: Number(resource.heatUpMinutes) || 0, warm: isWarmAt(others, use.from, Number(resource.heatRetentionMinutes) || 0),
        });
        if (!refused) continue;
        const stay = use.kind === 'session' || use.reservationId;
        const who = nameOf(stay && use.reservationId ? guestOfStay(use.reservationId) : guestOfBooking(use.bookingId));
        const start = formatTimeShort(use.start) || use.start;
        found.push({
          key: `${resource.id}-${use.date}-${start}-${use.bookingId || `stay-${use.reservationId}`}`,
          label: `${dayText(use.date)} ${hourText(start)} · ${who}`,
          detail: resource.name,
          url: use.bookingId ? `/passages/${use.bookingId}` : `/reservations/${use.reservationId}`,
          at: `${use.date}T${start}`,
        });
      }
    }
    found.sort((a, b) => a.at.localeCompare(b.at));
    return { sessions: found.map(({ at, ...item }) => item), effects: sessionEffects({ startAt, endAt }) };
  }

  return { impactOf };
}

module.exports = { createAbsenceImpact };
