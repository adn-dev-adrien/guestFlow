/**
 * Reads behind catalogue/utils/babyBedSupplement.js: the stay's cots and its option lines belong to the reservations domain, above the
 * catalogue, which answers through the `reservations` port (specs/tech/owner-read-views.md, rule 6).
 */
const stays = () => require('../ports/reservations');

const findBabyBedsOfStay = (database, id) => stays().findBabyBedsOfStay(database, id);
const findOptionLineOfStay = (database, id, optionId) => stays().findOptionLineOfStay(database, id, optionId);

module.exports = { findBabyBedsOfStay, findOptionLineOfStay };
