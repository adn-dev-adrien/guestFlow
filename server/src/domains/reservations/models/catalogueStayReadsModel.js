// What the catalogue reads of the stays and their lines, which sit above it: the reservations domain answers through the catalogue's
// `reservations` port, wired by `db/bootstrap.js` (specs/tech/owner-read-views.md, rule 6). Same statements as the catalogue models ran,
// the catalogue tables read through their views.

const { dayReached } = require('../../pricing/utils/pricing/stayClock');
const { todayIso } = require('../../../shared/localDate');

function findBabyBedsOfStay(database, id) {
  return database.prepare('SELECT babyBeds FROM reservations WHERE id = ?').get(id);
}

function findOptionLineOfStay(database, id, optionId) {
  return database.prepare('SELECT 1 AS present FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(id, optionId);
}

// A stored reservation (not a devis) that has received no money at all: no acompte, no solde, no complement, no installment.
function isUnpaidReservation(database, bookingId) {
  const row = database.prepare('SELECT kind, depositPaid, balancePaid, complementPaid, installmentsPaidAmount FROM reservations WHERE id = ?').get(Number(bookingId));
  return Boolean(row) && row.kind === 'reservation' && !row.depositPaid && !row.balancePaid && !row.complementPaid && !(Number(row.installmentsPaidAmount) > 0);
}

// A stored reservation (not a devis, which keeps its price lock) whose arrival day, as being saved, is still ahead.
function isStoredReservationBeforeArrival(database, bookingId, startDate) {
  const row = database.prepare('SELECT kind FROM reservations WHERE id = ?').get(Number(bookingId));
  return Boolean(row) && row.kind === 'reservation' && !dayReached(startDate, todayIso());
}

function listClientIdsOfProperty(database, propertyId) {
  return database.prepare('SELECT DISTINCT clientId FROM reservations WHERE propertyId = ?').all(propertyId);
}

function listStoredResourceLines(database, bookingId) {
  return database.prepare('SELECT * FROM reservation_resources WHERE reservationId = ?').all(Number(bookingId));
}

function listSessionsOfStaysUsingResource(database, resourceId) {
  return database.prepare(`
          SELECT rr.reservationId, rr.sessions FROM reservation_resources rr
            JOIN reservations res ON res.id = rr.reservationId
           WHERE rr.resourceId = ? AND res.kind = 'reservation'
             AND rr.sessions IS NOT NULL AND TRIM(rr.sessions) != ''
        `).all(Number(resourceId));
}

function listStoredSessionsOfStay(database, reservationId, resourceId) {
  return database.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ? AND resourceId = ?')
    .all(Number(reservationId), Number(resourceId));
}

function listStaysUsingResource(database, resourceId) {
  return database.prepare(`
      SELECT r.id, r.propertyId, p.name AS propertyName, r.startDate, r.endDate, r.platform, rr.quantity
      FROM reservation_resources rr
      JOIN reservations r ON r.id = rr.reservationId
      LEFT JOIN read_properties p ON p.id = r.propertyId
      WHERE r.kind = 'reservation' AND rr.resourceId = ?
      ORDER BY r.startDate DESC, r.id DESC
    `).all(Number(resourceId));
}

function listCotsHeldRows(database, { startDate, endDate, propertyId = null, excludeId = null }) {
  let sql = "SELECT startDate, endDate, babyBeds AS count FROM reservations WHERE kind = 'reservation' AND startDate < ? AND endDate > ? AND COALESCE(babyBeds, 0) > 0";
  const params = [endDate, startDate];
  if (Array.isArray(propertyId)) {
    sql += ` AND propertyId IN (${propertyId.map(() => '?').join(',') || 'NULL'})`;
    params.push(...propertyId.map(Number));
  } else if (propertyId) { sql += ' AND propertyId = ?'; params.push(propertyId); }
  if (excludeId) { sql += ' AND id != ?'; params.push(Number(excludeId)); }
  return database.prepare(sql).all(...params);
}

function listResourceHeldRows(database, { resourceId, startDate, endDate, excludeId = null }) {
  let sql = `
    SELECT r.startDate, r.endDate, rr.quantity AS count
    FROM reservation_resources rr
    JOIN reservations r ON r.id = rr.reservationId
    WHERE r.kind = 'reservation' AND rr.resourceId = ? AND r.startDate < ? AND r.endDate > ?
  `;
  const params = [resourceId, endDate, startDate];
  if (excludeId) { sql += ' AND rr.reservationId != ?'; params.push(Number(excludeId)); }
  return database.prepare(sql).all(...params);
}

module.exports = {
  findBabyBedsOfStay,
  findOptionLineOfStay,
  listClientIdsOfProperty,
  isUnpaidReservation,
  isStoredReservationBeforeArrival,
  listStoredResourceLines,
  listSessionsOfStaysUsingResource,
  listStoredSessionsOfStay,
  listStaysUsingResource,
  listCotsHeldRows,
  listResourceHeldRows,
};
