/**
 * SQL moved out of server/src/domains/reservations/utils/stayInvitation.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare('SELECT startDate, endDate FROM reservations WHERE id = ?').get(id);
}

function findEmailTemplatesByStableKey(db, CONFIRMATION) {
  return require('../ports/emails').findEmailTemplatesByStableKey(db, CONFIRMATION);
}

module.exports = {
  findReservationsById,
  findEmailTemplatesByStableKey,
};
