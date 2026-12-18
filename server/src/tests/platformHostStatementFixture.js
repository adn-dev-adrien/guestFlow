// Shared fixture of the specs/platforms/platform-host-statement-and-commission-vat.md suites: a minimal engine database (one lodging, a
// ménage and a linge option, the three tourist-tax modes of the platforms) and the production figures of 2026-11-26.
const { testDb, insertRow, settings, property, option } = require('./testDb');

const MODES = { reversed: [1, 0], remits: [1, 1], owner: [0, 0] };

function createDb() {
  const db = testDb();
  settings(db, { vatRate: 10 });
  // The hand-built lodging carried these values as its column defaults; the real table defaults differ (1.2 € of tax, balance 7 days, no capacity limit).
  property(db, { id: 1, name: 'Gîte', touristTaxPerDayPerPerson: 1.2, balanceDaysBefore: 7, maxGuests: null });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  option(db, { id: 1, title: 'Ménage', priceType: 'per_stay', price: 80 });
  option(db, { id: 2, title: 'Linge', priceType: 'per_stay', price: 0 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 1 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 2 });
  return db;
}

function addPlatform(db, name, mode, commissionPercent = 0) {
  const [collects, remitted] = MODES[mode];
  insertRow(db, 'platforms', { name, collectsTouristTax: collects, touristTaxRemittedByPlatform: remitted, commissionPercent });
  insertRow(db, 'ical_sources', { propertyId: 1, name, url: `https://example.test/${name.toLowerCase()}.ics`, platformKey: name.toLowerCase(), platformLabel: name });
}

const STAY = {
  propertyId: 1, checkInTime: '15:00', checkOutTime: '10:00', children: 0, teens: 0, babies: 0,
  customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '', depositPaid: false, balancePaid: false,
};

const MENAGE_PAID = { optionId: 1, quantity: 1, inComplement: 0 };
const LINGE = { optionId: 2, quantity: 1, inComplement: 0 };

// The stays of the accountant's October review (specs/platforms/platform-host-statement-and-commission-vat.md §1), figures measured in production.
const FRAISSE = {
  ...STAY, startDate: '2026-10-10', endDate: '2026-10-12', adults: 13, platformPaidAdults: 10, platformPaidGuests: 10, platformPaidOccupants: 10, // date-literal-ok: measured production stays handed to the pure pricing engine; the suites pass with the clock in 2032
  selectedOptions: [MENAGE_PAID, LINGE], offeredOptionIds: [2], platform: 'Airbnb',
  platformGrossAmount: 805, platformTouristTaxAmount: 24, platformPayoutAmount: 704.22,
};
const DAUSQUE = {
  ...STAY, startDate: '2026-10-01', endDate: '2026-10-03', adults: 6, // date-literal-ok: measured production stays handed to the pure pricing engine; the suites pass with the clock in 2032
  selectedOptions: [MENAGE_PAID], offeredOptionIds: [1], platform: 'GitesDeFrance',
  platformGrossAmount: 864, platformTouristTaxAmount: 36, platformPayoutAmount: 786,
};
const TOUSSAINT = {
  ...STAY, startDate: '2026-12-26', endDate: '2026-12-30', adults: 5, selectedOptions: [], platform: 'Airbnb', // date-literal-ok: measured production stays handed to the pure pricing engine; the suites pass with the clock in 2032
  platformGrossAmount: 1154.6, platformTouristTaxAmount: 52.8, platformPayoutAmount: 1028.44,
};
const GILIBERT = {
  ...STAY, startDate: '2027-01-10', endDate: '2027-01-12', adults: 11, selectedOptions: [], platform: 'Booking', // date-literal-ok: measured production stays handed to the pure pricing engine; the suites pass with the clock in 2032
  platformGrossAmount: 690, platformTouristTaxAmount: 20.02, platformPayoutAmount: 596.58,
};

module.exports = {
  createDb, addPlatform, STAY, MENAGE_PAID, LINGE, FRAISSE, DAUSQUE, TOUSSAINT, GILIBERT,
};
