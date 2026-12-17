// Held cots and resource quantities per stay, read by utils/stockPeak.js to find the busiest night: the stays sit above the catalogue,
// which asks through the `reservations` port (specs/tech/owner-read-views.md, rule 6).
const stays = () => require('../ports/reservations');

const cotsHeldRows = (database, args) => stays().listCotsHeldRows(database, args);
const resourceHeldRows = (database, args) => stays().listResourceHeldRows(database, args);

module.exports = { cotsHeldRows, resourceHeldRows };
