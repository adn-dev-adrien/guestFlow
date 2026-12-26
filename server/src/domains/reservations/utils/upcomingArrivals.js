/**
 * What the Planning and the dashboard cards read of a reservation (specs/planning/upcoming-reservations-cards.md rule 6,
 * specs/tech/inte-performance.md rule 12): French day label and the lean card / row shapes. Display shaping only (CLAUDE.md §6.0).
 */

const { departureDueOf } = require('./departureDue');
const { getNightBlocksFromTimes } = require('./occupancy');

const DAY_LABEL = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
});

const DAY_LABEL_WITH_YEAR = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});

/**
 * `2026-10-23` → `vendredi 23 octobre`. With `today` given, a day outside today's year carries its
 * year (`samedi 3 avril 2027`), so a date months away is never read as this year's.
 */
function frenchDayLabel(isoDate, today) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  const otherYear = today && String(isoDate).slice(0, 4) !== String(today).slice(0, 4);
  return (otherYear ? DAY_LABEL_WITH_YEAR : DAY_LABEL).format(d);
}

// What the arrival card and its page read, field by field (specs/tech/inte-performance.md rule 12). The
// fiche behind a card is fetched by the fiche itself; the SAS opens by id and loads its own data.
const CARD_FIELDS = [
  'id', 'startDate', 'clientId', 'firstName', 'lastName', 'propertyName', 'platform', 'checkInTime', 'checkInReady',
  'cardKey', 'propertyId', 'adults', 'children', 'teens', 'babies', 'doubleBeds', 'singleBeds', 'babyBeds', 'notes',
  'complementAmount', 'complementPaid', 'complementDeferredToCheckout', 'cautionAmount', 'cautionReceived',
  'bedLinenAlert', 'arrivalSasDoneAt', 'arrivalSasLock', 'checkInStatusEditable',
];
const pick = (source, keys) => Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));

/** One arrival as the card renders it: the fields above, and each option / resource by name and quantity. */
function toArrivalCard(reservation) {
  return {
    ...pick(reservation, CARD_FIELDS),
    options: (reservation.options || []).map((o) => pick(o, ['title', 'billedUnits', 'quantity'])),
    resources: (reservation.resources || []).map((r) => pick(r, ['name', 'billedUnits', 'quantity'])),
  };
}

const DEPARTURE_FIELDS = [
  'id', 'cardKey', 'startDate', 'endDate', 'clientId', 'firstName', 'lastName', 'propertyName', 'platform', 'checkOutTime', 'checkOutDone',
  'departureHandoverNote', 'departureSasDoneAt', 'departureSasLock', 'checkOutStatusEditable',
];

/** One departure as `DepartureMiniRow` renders it (specs/tech/inte-performance.md rule 22), with what is left to collect (arrival-sas-rework rule 46). */
function toDepartureRow(reservation) {
  return { ...pick(reservation, DEPARTURE_FIELDS), departureDue: departureDueOf(reservation) };
}

/** One stay of a reservation list as the fiche's conflict checks and mini planning read it (colour by platform, name in the tooltip) (rule 20). */
const OCCUPANCY_FIELDS = ['id', 'propertyId', 'startDate', 'endDate', 'checkInTime', 'checkOutTime', 'blocksPreviousNight', 'blocksNextNight', 'platform', 'firstName', 'lastName', 'past'];
function toOccupancyRow(reservation) {
  // The flags are derived from the times, as the availability check does, never read from the stored columns an iCal update leaves stale.
  return { ...pick(reservation, OCCUPANCY_FIELDS), ...getNightBlocksFromTimes(reservation.checkInTime, reservation.checkOutTime) };
}

module.exports = { frenchDayLabel, toArrivalCard, CARD_FIELDS, toDepartureRow, DEPARTURE_FIELDS, toOccupancyRow, OCCUPANCY_FIELDS };
