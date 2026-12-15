const pricingInputModel = require('../../reservations/models/pricingInputModel');
const { resolveGlobalPlatformTaxRow } = pricingInputModel;
const { modeRowOfSnapshot } = require('../../catalogue/utils/platformTaxMode');
const { roundMoney } = require('../../../shared/money');
const {
  computeTouristTaxBreakdown, resolveAddedGuestsTouristTax, platformCollectsTouristTax, touristTaxRemittedByOwner,
} = require('./pricing/touristTax');
const {
  parseJsonArray,
  addDaysToIsoDate,
  normalizeDateRanges,
  getBoundsFromDateRanges,
  parseRuleDateRanges,
  buildDefaultProgressiveTiers,
  normalizeProgressiveTiers,
  buildProgressivePreview,
  getRuleNightBaseForDate,
  matchNightRule,
  effectiveMinNightsForDate,
  calculateBaseStayPrice,
  hasUnpricedNights,
} = require('./pricing/nights');
const { grossFromNet } = require('./pricing/platformPrice');
const articles = require('./pricing/articles');
const { applyFreeUnitsToLine } = require('./pricing/allowances');
const { allocateDiscount, fixedDiscountEuros } = require('./pricing/discounts');
const { computeExtraGuestSurcharge, splitExtraGuestCount } = require('./pricing/extraGuests');
const { getApplicableOptions, getApplicableResources } = require('../../reservations/ports/catalogueProvider');
const { compose, touristTaxFigure } = require('./pricing/compose');
const { withQuantityUnit } = require('./pricing/steps/extras');
const { timeToDecimalHour, computeAutoTimedOptionContext } = require('./pricing/timedOptions');

const {
  getTypeMultiplier, computePercentOfStayAmount, resolveServedPersons, resolveNonCardUnits,
  calculateProgressiveParticipantOptionTotal, normalizeOptionProgressiveTiers,
} = articles;

// `snapshot` (D-L2-9): the mode a stay's tax was collected under, read before the platform's live mode.
function isPlatformCollectingTouristTax(db, propertyId, platformKey, snapshot = null) {
  return platformCollectsTouristTax(platformKey, modeRowOfSnapshot(snapshot) || resolveGlobalPlatformTaxRow(db, platformKey));
}

function isTouristTaxRemittedByOwner(db, propertyId, platformKey, snapshot = null) {
  return touristTaxRemittedByOwner(platformKey, modeRowOfSnapshot(snapshot) || resolveGlobalPlatformTaxRow(db, platformKey));
}

// `input.storedStaySale` (rules 8, 9, 54): the quote of a sale on the stored stay, named by its seller (`extraSale` through
// `performUpdate(…, { sale: 'fiche' | 'sas' | 'shop' })`); `input.storedSaleFigures` the stay's stored extra guests and tax (rule 8).
function calculateReservationQuote(input) {
  const stay = pricingInputModel.load(input);
  if (stay.error) return stay;
  return compose(stay, { sale: (input && input.storedStaySale) || null, stored: (input && input.storedSaleFigures) || null });
}

// The tax figures of a stay (`touristTaxOriginalTotal`, `platformTouristTaxWithheld`) without pricing the rest of it.
function calculateTouristTaxFigure(input) {
  const stay = pricingInputModel.load(input);
  if (stay.error) return stay;
  return touristTaxFigure(stay);
}

module.exports = {
  roundMoney,
  calculateBaseStayPrice,
  grossFromNet,
  computeExtraGuestSurcharge,
  splitExtraGuestCount,
  parseJsonArray,
  normalizeOptionProgressiveTiers,
  calculateProgressiveParticipantOptionTotal,
  computeTouristTaxBreakdown,
  normalizeDateRanges,
  getBoundsFromDateRanges,
  parseRuleDateRanges,
  addDaysToIsoDate,
  buildDefaultProgressiveTiers,
  normalizeProgressiveTiers,
  buildProgressivePreview,
  calculateReservationQuote,
  calculateTouristTaxFigure,
  isPlatformCollectingTouristTax,
  isTouristTaxRemittedByOwner,
  getTypeMultiplier,
  computePercentOfStayAmount,
  resolveServedPersons,
  resolveNonCardUnits,
  effectiveMinNightsForDate,
  getRuleNightBaseForDate,
  matchNightRule,
  hasUnpricedNights,
  // The engine's own reading of a lodging's catalogue and of the free units, for the guest app's shop
  // (specs/guest-app/guest-app.md rules 24-25): it shows what the fiche will price.
  applyFreeUnitsToLine,
  // The stay discount's own allocation and the reading of the stored « Remise € » (domain-privatization rule 16ter: its quote shows what the save stores).
  allocateDiscount,
  fixedDiscountEuros,
  getApplicableOptions,
  getApplicableResources,
};

module.exports.__test = {
  withQuantityUnit,
  timeToDecimalHour,
  computeAutoTimedOptionContext,
  normalizeOptionProgressiveTiers,
  calculateProgressiveParticipantOptionTotal,
  computeTouristTaxBreakdown,
  resolveAddedGuestsTouristTax,
  calculateReservationQuote,
  isPlatformCollectingTouristTax,
  isTouristTaxRemittedByOwner,
};