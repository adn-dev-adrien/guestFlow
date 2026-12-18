/**
 * Context of the reservations model: the catalogue provider and the booking-lines model every other part reads.
 * Built first by createReservationsModel.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const { registerDirectChannelSql } = require('../../catalogue/utils/platformNameFormat');
const { create: createCatalogueProvider } = require('../ports/catalogueProvider');
const bookingLinesModel = require('./bookingLinesModel');

function build(ctx) {
  const { database } = ctx;
  const catalogue = createCatalogueProvider(database);
  // The own channels, read at query time (specs/plugins/plugins-phase-p-productisation.md rule 19).
  registerDirectChannelSql(database);
  // Every write to reservation_options / _custom_options / _resources / _nights goes through this
  // shared store, which `devisModel` uses too (specs/devis/devis-extras-parity-and-price-lock.md §4.1).
  const bookingLines = bookingLinesModel.buildModel(database);
  return { bookingLines, catalogue };
}

module.exports = { build };
