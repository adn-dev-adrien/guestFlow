/**
 * The stays a property holds without carrying their row — a privatization's non-lead properties
 * (specs/reservations/domain-privatization.md rule 12) — in the shape of `GET /api/reservations?view=occupancy`, so the fiche's conflict hint
 * and mini planning see them like any other stay of the property (the calendar reads the same holds). Only a held row carries `occupied`:
 * `false` = « Bloqué seulement », no cleaning window (rule 12bis).
 */

const { heldStays, EVER } = require('./stayHolds');
const { localHourMinute, todayIso, stayHasEnded } = require('./localDate');
const { toOccupancyRow } = require('./upcomingArrivals');

function heldOccupancyRows(database, { propertyId, from, to }) {
  if (!propertyId) return [];
  const holderOf = database.prepare(`
    SELECT r.platform, r.departureSasDoneAt, c.firstName, c.lastName FROM reservations r LEFT JOIN clients c ON c.id = r.clientId WHERE r.id = ?
  `);
  const today = todayIso();
  const nowTime = localHourMinute(new Date());
  return heldStays({ propertyId, from: from || EVER.from, to: to || EVER.to })
    .filter((stay) => (!from || stay.endDate >= from) && (!to || stay.startDate <= to))
    .map((stay) => {
      const holder = holderOf.get(stay.id);
      if (!holder) return null;
      return {
        ...toOccupancyRow({ ...holder, ...stay, past: stayHasEnded({ ...stay, departureSasDoneAt: holder.departureSasDoneAt }, today, nowTime) }),
        occupied: stay.occupied,
      };
    })
    .filter(Boolean);
}

module.exports = { heldOccupancyRows };
