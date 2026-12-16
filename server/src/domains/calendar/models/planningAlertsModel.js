/**
 * Planning cleaning alerts model (specs/planning/planning-arrival-alerts.md §3 rules 7–10): loads the stays
 * around the window — including the ones that started before it, whose checkout can collide with an
 * arrival of the window — and the properties' cleaning hours, then hands them to the pure
 * `utils/planningArrivalAlerts`.
 */

const { addDays } = require('../../../shared/dateDays');
const { computePlanningAlerts } = require('../utils/planningArrivalAlerts');
const stayComposers = require('../../catalogue/utils/stayComposers');

// A checkout further than this from the window cannot reach it through a cleaning, nor an arrival
// further than this be reached by a checkout of the window.
const MARGIN_DAYS = 7;

// specs/reservations/domain-privatization.md rule 22 — a stay composed over several properties cleans every property it occupied, each with its own hours.
function perOccupiedProperty(database, stays) {
  const entries = stayComposers.displayOf(database, stays.map((s) => s.id));
  if (entries.size === 0) return stays;
  return stays.flatMap((stay) => {
    const entry = entries.get(Number(stay.id));
    const occupied = entry ? entry.properties.filter((p) => p.occupied) : [];
    return occupied.length ? occupied.map((p) => ({ ...stay, propertyId: p.propertyId })) : [stay];
  });
}

function buildModel(database) {
  const staysStmt = database.prepare(`
    SELECT r.id, r.propertyId, r.startDate, r.endDate, r.checkInTime, r.checkOutTime,
           r.icalOriginalSummary, c.firstName, c.lastName
      FROM read_reservations r
      LEFT JOIN read_clients c ON c.id = r.clientId
     WHERE r.kind = 'reservation' AND r.endDate >= ? AND r.startDate <= ?
  `);
  const propertiesStmt = database.prepare('SELECT id, cleaningHours, defaultCheckIn, defaultCheckOut FROM read_properties');

  return {
    alertsInRange({ from, to }) {
      const stays = perOccupiedProperty(database, staysStmt.all(addDays(from, -MARGIN_DAYS), addDays(to, MARGIN_DAYS)));
      const properties = propertiesStmt.all();
      const cleaningHoursByProperty = Object.fromEntries(properties.map((p) => [p.id, p.cleaningHours]));
      const propertyTimes = Object.fromEntries(properties.map((p) => [p.id, { checkIn: p.defaultCheckIn, checkOut: p.defaultCheckOut }]));
      return computePlanningAlerts({ stays, cleaningHoursByProperty, propertyTimes, from, to });
    },
  };
}

const db = require('../../../database');
const defaultModel = buildModel(db);
defaultModel.buildModel = buildModel;

module.exports = defaultModel;
