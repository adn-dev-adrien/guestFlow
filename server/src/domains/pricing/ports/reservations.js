/**
 * Reservations — what the pricing reads of the stays above it: the engine's input of a stay, the lodging's catalogue as sold, a stored
 * stay quoted again, the solde's captured contribs, the departure-charge filter of the stay's custom lines, and the tourist-tax freeze columns of a
 * save. `db/bootstrap.js` (a composition root) wires the functions; each is the one of the same name in the reservations domain.
 *
 *   loadStayInput(input)                     `reservations/models/pricingInputModel.js` (`load`)
 *   applicableOptions(db, propertyId, opts)  `reservations/ports/catalogueProvider.js` (`getApplicableOptions`)
 *   applicableResources(db, propertyId, opts) `reservations/ports/catalogueProvider.js` (`getApplicableResources`)
 *   quoteStoredReservation(db, row)          `reservations/utils/storedReservationQuote.js`
 *   soldeCaptureTrusted(db, row)             `reservations/utils/complementPaidSplit.js`
 *   notDepartureCharge(db, alias)            `reservations/utils/departureChargeLines.js`
 *   writeTouristTaxFreeze(db, base, occupants, unit, frozenAt, id)  `reservations/models/touristTaxFreezeWritesModel.js`
 *
 * The reads of the stay tables (specs/tech/owner-read-views.md, rule 6), all in `reservations/models/pricingStayReadsModel.js`:
 *   stayRow(db, id) / listStayLinesWithRowid(db, id, notDepartureCharge) / sumPricedExtrasCents(db, id, notDepartureCharge)
 *   bucketAmountsOf(db, id) / taxOnArrivalOfStay(db, fragment, id) / storedFreezeRow(db, id) / stayTaxFacts(db, id)
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('PRICING_RESERVATIONS_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  loadStayInput: (...args) => wired().loadStayInput(...args),
  applicableOptions: (...args) => wired().applicableOptions(...args),
  applicableResources: (...args) => wired().applicableResources(...args),
  quoteStoredReservation: (...args) => wired().quoteStoredReservation(...args),
  soldeCaptureTrusted: (...args) => wired().soldeCaptureTrusted(...args),
  notDepartureCharge: (...args) => wired().notDepartureCharge(...args),
  writeTouristTaxFreeze: (...args) => wired().writeTouristTaxFreeze(...args),
  stayRow: (...args) => wired().stayRow(...args),
  listStayLinesWithRowid: (...args) => wired().listStayLinesWithRowid(...args),
  sumPricedExtrasCents: (...args) => wired().sumPricedExtrasCents(...args),
  bucketAmountsOf: (...args) => wired().bucketAmountsOf(...args),
  taxOnArrivalOfStay: (...args) => wired().taxOnArrivalOfStay(...args),
  storedFreezeRow: (...args) => wired().storedFreezeRow(...args),
  stayTaxFacts: (...args) => wired().stayTaxFacts(...args),
};
