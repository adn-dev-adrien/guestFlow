/**
 * SQL moved out of server/scripts/diagnose-shared-clients.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findSqliteMasterByTypeAndName(db, name) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

function pragmaTableInfo(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all();
}

function listClientsByClientIdAndSourceType(db, kindFilter) {
  return db.prepare(`
    SELECT c.id, c.firstName, c.lastName, c.email, c.phone
    FROM clients c
    WHERE (trim(ifnull(c.email, '')) != '' OR trim(ifnull(c.phone, '')) != '')
      AND (SELECT COUNT(*) FROM reservations r WHERE r.clientId = c.id ${kindFilter}) >= 2
      AND EXISTS (SELECT 1 FROM reservations r WHERE r.clientId = c.id AND r.sourceType = 'ical' ${kindFilter})
    ORDER BY c.id
  `).all();
}

function prepareSelectReservationsByClientId(db, number, gross, kindFilter) {
  return db.prepare(`
    SELECT r.id, ${number} AS reservationNumber, r.startDate, r.endDate, r.platform, r.sourceType,
           ${gross} AS platformGrossAmount, p.name AS propertyName
    FROM reservations r LEFT JOIN properties p ON p.id = r.propertyId
    WHERE r.clientId = ? ${kindFilter}
    ORDER BY r.startDate, r.id
  `);
}

module.exports = {
  findSqliteMasterByTypeAndName,
  pragmaTableInfo,
  listClientsByClientIdAndSourceType,
  prepareSelectReservationsByClientId,
};
