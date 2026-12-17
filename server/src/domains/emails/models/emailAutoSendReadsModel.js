// The prepared reads of the automatic e-mail runner (utils/emailAutoSendRunner.js): the stays whose anchor date falls on
// the day, and what each one needs to render its e-mail. Each factory returns a statement bound to the handle given.

const { notDepartureCharge } = require('../../reservations/utils/departureChargeLines');

function staysByStartStatement(database) {
  return database.prepare(`
    SELECT * FROM read_reservations
    WHERE COALESCE(kind, 'reservation') = 'reservation'
      AND date(startDate, ? || ' days') = ?
  `);
}

function paymentAnchorStatement(database, anchor, amountColumn, paidColumn) {
  return database.prepare(`
    SELECT * FROM read_reservations
    WHERE COALESCE(kind, 'reservation') = 'reservation'
      AND ${anchor} IS NOT NULL
      AND COALESCE(${amountColumn}, 0) > 0
      AND COALESCE(${paidColumn}, 0) != 1
      AND date(${anchor}, ? || ' days') = ?
      AND is_direct_channel(platform) = 1
  `);
}

function clientStatement(database) {
  return database.prepare('SELECT * FROM read_clients WHERE id = ?');
}

function propertyStatement(database) {
  return database.prepare('SELECT * FROM read_properties WHERE id = ?');
}

function optionsStatement(database) {
  return database.prepare(`
    SELECT ro.*, o.title, o.autoOptionType, o.displayToClient
    FROM read_reservation_options ro
    JOIN read_options o ON o.id = ro.optionId
    WHERE ro.reservationId = ?
  `);
}

function resourcesStatement(database) {
  return database.prepare(`
    SELECT rr.*, res.name
    FROM read_reservation_resources rr
    JOIN read_resources res ON res.id = rr.resourceId
    WHERE rr.reservationId = ?
  `);
}

function customOptionsStatement(database) {
  return database.prepare(`
    SELECT * FROM read_reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)}
  `);
}

function bedLinenDefaultStatement(database) {
  return database.prepare(`
    SELECT 1 FROM read_property_option_defaults d
    JOIN read_options o ON o.id = d.optionId
    WHERE d.propertyId = ? AND o.autoOptionType = 'bed_linen' AND d.offered = 1
    LIMIT 1
  `);
}

module.exports = {
  staysByStartStatement, paymentAnchorStatement, clientStatement, propertyStatement, optionsStatement, resourcesStatement,
  customOptionsStatement, bedLinenDefaultStatement,
};
