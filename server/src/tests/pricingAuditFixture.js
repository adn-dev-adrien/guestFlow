/**
 * Shared in-memory database for the 2026-10-27 pricing-engine audit suites (one suite per finding).
 * A minimal schema the engine reads: one property, one season, two options, an optional platform list.
 */
const { testDb, insertRow, settings, property, option } = require('./testDb');

function pricingAuditDb({
  unit = 'per_stay', included = 2, extraGuestPrice = 20, touristTax = 0, depositPercent = 30, platforms = [],
} = {}) {
  const db = testDb();
  // directDepositEnabled 1: the hand-built settings had no such column (read as on); the real default is 0.
  settings(db, { vatRate: 10, directDepositEnabled: 1 });
  // maxGuests 10 and depositEnabled 1: the hand-built lodging had no such column (read as always on / unbounded); the real ones default to 2 and 0.
  property(db, {
    id: 1, name: 'Gîte', maxGuests: 10, depositEnabled: 1, basePriceIncludedGuests: included, extraGuestPrice, extraGuestPriceUnit: unit,
    touristTaxPerDayPerPerson: touristTax, depositPercent,
  });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, label: 'Standard', pricePerNight: 300 });
  option(db, { id: 10, title: 'Ménage', priceType: 'per_stay', price: 80 });
  option(db, { id: 11, title: 'Petit déjeuner', priceType: 'per_person_per_night', price: 8 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 11 });
  for (const p of platforms) {
    insertRow(db, 'platforms', { name: p.name, collectsTouristTax: p.collects ?? 1, touristTaxRemittedByPlatform: p.remits ?? 1, countsAsDirect: p.countsAsDirect ?? 0 });
  }
  return db;
}

const STAY = {
  propertyId: 1, startDate: '2026-05-01', endDate: '2026-05-03', checkInTime: '15:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0, selectedOptions: [], customOptions: [], selectedResources: [],
  discountPercent: 0, customPrice: '', bookingDate: '2026-01-10',
};

// The locked line a save stores for an option line of a quote.
function storedOptionLine(line) {
  return {
    optionId: line.optionId, quantity: line.quantity, unitPrice: line.unitPrice, billedUnits: line.billedUnits,
    priceType: line.priceType, totalPrice: line.totalPrice, offered: 0,
  };
}

const storedNights = (quote) => quote.nightlyBreakdown.map(({ date, price, pricingMode, seasonLabel }) => ({
  date, price, pricingMode, seasonLabel,
}));

module.exports = { pricingAuditDb, STAY, storedOptionLine, storedNights };
