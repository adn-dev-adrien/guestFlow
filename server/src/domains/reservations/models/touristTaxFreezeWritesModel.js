/**
 * The write of a save's tourist-tax freeze columns (specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rules 10-14):
 * the base, occupants and unit amount that produced the stored tax, and the freeze stamp (never moved once set). The pricing decides
 * what to write (`pricing/utils/touristTaxFreeze.js`) and calls this through `pricing/ports/reservations.js`; `reservations` is the
 * owner of the columns. Runs on the handle it is given, inside the save's transaction.
 */

function writeTouristTaxFreeze(database, baseHt, occupantsCount, unitAmount, frozenAt, reservationId) {
  database.prepare(`
    UPDATE reservations
    SET touristTaxFrozenBaseHt = ?,
        touristTaxFrozenOccupants = ?,
        touristTaxFrozenUnitAmount = ?,
        touristTaxFrozenAt = COALESCE(touristTaxFrozenAt, ?)
    WHERE id = ?
  `).run(baseHt, occupantsCount, unitAmount, frozenAt, reservationId);
}

module.exports = { writeTouristTaxFreeze };
