/**
 * SQL moved out of server/src/domains/reservations/utils/stayInvitation.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare('SELECT startDate, endDate FROM reservations WHERE id = ?').get(id);
}

function findEmailTemplatesByStableKey(db, CONFIRMATION) {
  return db.prepare('SELECT id FROM email_templates WHERE stableKey = ?').get(CONFIRMATION);
}

module.exports = {
  findReservationsById,
  findEmailTemplatesByStableKey,
};
