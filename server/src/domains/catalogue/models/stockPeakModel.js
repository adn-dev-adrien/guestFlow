// Held cots and resource quantities per stay, read by utils/stockPeak.js to find the busiest night.

function cotsHeldRows(database, { startDate, endDate, propertyId = null, excludeId = null }) {
  let sql = "SELECT startDate, endDate, babyBeds AS count FROM reservations WHERE kind = 'reservation' AND startDate < ? AND endDate > ? AND COALESCE(babyBeds, 0) > 0";
  const params = [endDate, startDate];
  if (Array.isArray(propertyId)) {
    sql += ` AND propertyId IN (${propertyId.map(() => '?').join(',') || 'NULL'})`;
    params.push(...propertyId.map(Number));
  } else if (propertyId) { sql += ' AND propertyId = ?'; params.push(propertyId); }
  if (excludeId) { sql += ' AND id != ?'; params.push(Number(excludeId)); }
  return database.prepare(sql).all(...params);
}

function resourceHeldRows(database, { resourceId, startDate, endDate, excludeId = null }) {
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

module.exports = { cotsHeldRows, resourceHeldRows };
