// Shared fixture of the composed-stay-shared-options suites (specs/reservations/composed-stay-shared-options.md): the app's schema in memory, La Granja (lead, 6 places)
// and Aventura (4 places), the plugin registered on it. Each suite seeds its own articles on top.

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { refreshReadViews } = require('../../../db/readViews');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const { applyPluginSchema } = require('../../sdk/testing');
const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');
const { todayIso } = require('../../../shared/localDate');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
const plugin = require('../index');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'schema.sql'), 'utf8');
const ID = 'domain-privatization';
const inDays = (days) => addDaysToIsoDate(todayIso(), days);
const RANGE = JSON.stringify([{ startDate: inDays(-365), endDate: inDays(730) }]);
const [GRANJA, AVENTURA] = [1, 2];
const [D0, D3] = [inDays(60), inDays(63)];

function addColumn(db, table, name, type) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}

function seed() {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  addColumn(db, 'reservation_options', 'propertyId', 'INTEGER');
  addColumn(db, 'reservation_options', 'stayWide', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'options', 'stayWide', 'INTEGER NOT NULL DEFAULT 0');
  const property = db.prepare(`INSERT INTO properties (id, name, maxGuests, maxBabies, singleBeds, doubleBeds, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit,
    touristTaxMode, defaultCautionAmount, depositPercent) VALUES (?, ?, ?, 2, ?, ?, ?, 0, 'per_stay', 'none', 100, 50)`);
  property.run(GRANJA, 'La Granja', 6, 2, 3, 6);
  property.run(AVENTURA, 'Aventura', 4, 2, 2, 4);
  const rule = db.prepare('INSERT INTO pricing_rules (id, propertyId, pricePerNight, dateRanges, minNights) VALUES (?, ?, 100, ?, 1)');
  rule.run(1, GRANJA, RANGE);
  rule.run(2, AVENTURA, RANGE);
  applyPluginSchema(db, ID);
  return db;
}

// One article linked to both properties: `{ id, title, priceType, stayWide, extra: {column: value}, prices: { [propertyId]: [price, freeUnits] } }`.
function addOption(db, {
  id, title, priceType = 'per_stay', stayWide = 1, extra = {}, prices = {},
}) {
  const columns = { id, title, priceType, price: 0, stayWide, ...extra };
  db.prepare(`INSERT INTO options (${Object.keys(columns).join(', ')}) VALUES (${Object.keys(columns).map(() => '?').join(', ')})`).run(...Object.values(columns));
  Object.entries(prices).forEach(([propertyId, [price, freeUnits = 0]]) => {
    db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(Number(propertyId), id);
    db.prepare('INSERT INTO property_option_prices (propertyId, optionId, price, freeUnits) VALUES (?, ?, ?, ?)').run(Number(propertyId), id, price, freeUnits);
  });
}

function register(db) {
  registry.configure({ isActive: (id) => id === ID, allows: () => true });
  plugin.register(createContext(ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) }));
}

const unregister = () => { registry.discard(ID); registry.reset(); };

const FICHE = {
  startDate: D0, endDate: D3, checkInTime: '16:00', checkOutTime: '10:00', adults: 10, children: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '', kind: 'devis',
};
const composition = (mode, granja = 6, aventura = 4) => ({
  plugin: ID,
  mode,
  properties: [{ propertyId: GRANJA, occupied: true, adults: granja }, { propertyId: AVENTURA, occupied: true, adults: aventura }],
  extraBeds: [],
});
const MULTI = composition('multi');
const ESTATE = composition('privatization');
const quoteOf = (db, stayComposition, extra = {}) => calculateReservationQuote({ ...FICHE, propertyId: GRANJA, db, stayComposition, ...extra });

module.exports = {
  ID, GRANJA, AVENTURA, D0, D3, inDays, seed, addOption, addColumn, register, unregister, FICHE, composition, MULTI, ESTATE, quoteOf,
};
