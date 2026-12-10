/**
 * The plugin's own tables (specs/reservations/domain-privatization.md §5). Nothing in `database.js`: removing the plugin leaves the core schema as it was.
 */

const MIGRATIONS = [{
  name: 'tables_v1',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS privatizations (
        reservationId INTEGER PRIMARY KEY REFERENCES reservations(id) ON DELETE CASCADE,
        createdAt TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS privatization_properties (
        reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
        propertyId INTEGER NOT NULL,
        occupied INTEGER NOT NULL DEFAULT 1,
        adults INTEGER NOT NULL DEFAULT 0,
        children INTEGER NOT NULL DEFAULT 0,
        babies INTEGER NOT NULL DEFAULT 0,
        price REAL NOT NULL DEFAULT 0,
        touristTax REAL NOT NULL DEFAULT 0,
        tariffSnapshot TEXT,
        touristTaxDeclaredAt TEXT,
        PRIMARY KEY (reservationId, propertyId)
      );
      CREATE TABLE IF NOT EXISTS privatization_property_nights (
        reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
        propertyId INTEGER NOT NULL,
        date TEXT NOT NULL,
        seasonLabel TEXT,
        pricingMode TEXT,
        price REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (reservationId, propertyId, date)
      );
      CREATE TABLE IF NOT EXISTS privatization_extra_beds (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
        propertyId INTEGER NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        beds INTEGER NOT NULL DEFAULT 1,
        adults INTEGER NOT NULL DEFAULT 0,
        children INTEGER NOT NULL DEFAULT 0,
        pricePerPersonNight REAL NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_privatization_extra_beds_reservation ON privatization_extra_beds (reservationId);
    `);
  },
}, {
  // specs/reservations/multi-property-stays.md §5 — `'multi'`: several ordinary rentals gathered on one fiche (its rows are the chosen properties only).
  name: 'mode_v1',
  up: (db) => {
    const columns = db.prepare('PRAGMA table_info(privatizations)').all().map((c) => c.name);
    if (!columns.includes('mode')) db.exec("ALTER TABLE privatizations ADD COLUMN mode TEXT NOT NULL DEFAULT 'privatization'");
  },
}, {
  // specs/reservations/multi-property-stays.md rule 32 — the baby beds typed on a property's tile; NULL = one per baby placed there (every stored row).
  name: 'baby_beds_v1',
  up: (db) => {
    const columns = db.prepare('PRAGMA table_info(privatization_properties)').all().map((c) => c.name);
    if (!columns.includes('babyBeds')) db.exec('ALTER TABLE privatization_properties ADD COLUMN babyBeds INTEGER');
  },
}, {
  // specs/reservations/composed-stay-shared-options.md rule 14 — the doubles and singles typed for each property; NULL = the server's suggestion.
  name: 'linen_beds_v1',
  up: (db) => {
    const columns = db.prepare('PRAGMA table_info(privatization_properties)').all().map((c) => c.name);
    if (!columns.includes('doubleBeds')) db.exec('ALTER TABLE privatization_properties ADD COLUMN doubleBeds INTEGER');
    if (!columns.includes('singleBeds')) db.exec('ALTER TABLE privatization_properties ADD COLUMN singleBeds INTEGER');
  },
}, {
  // specs/reservations/composed-stay-party-per-property.md rule 14 — 1 when the operator placed the party by hand: the server then never re-places it; 0 = the server places (every stored row).
  name: 'party_by_hand_v1',
  up: (db) => {
    const columns = db.prepare('PRAGMA table_info(privatizations)').all().map((c) => c.name);
    if (!columns.includes('placementByHand')) db.exec('ALTER TABLE privatizations ADD COLUMN placementByHand INTEGER NOT NULL DEFAULT 0');
  },
}, {
  // specs/reservations/composed-stay-solo-parity.md rule 5quater — 1 when the extra-guest surcharge of this property is offered; 0 = billed (every stored row).
  name: 'extra_guest_surcharge_offered_v1',
  up: (db) => {
    const columns = db.prepare('PRAGMA table_info(privatization_properties)').all().map((c) => c.name);
    if (!columns.includes('extraGuestSurchargeOffered')) db.exec('ALTER TABLE privatization_properties ADD COLUMN extraGuestSurchargeOffered INTEGER NOT NULL DEFAULT 0');
  },
}, {
  // specs/reservations/domain-privatization.md rule 19bis — what a property row's « Déclaré » tick told the commune (its share of the tax and its people, JSON); NULL = ticked before this column or never ticked.
  name: 'declared_row_v1',
  up: (db) => {
    const columns = db.prepare('PRAGMA table_info(privatization_properties)').all().map((c) => c.name);
    if (!columns.includes('touristTaxDeclaredRow')) db.exec('ALTER TABLE privatization_properties ADD COLUMN touristTaxDeclaredRow TEXT');
  },
}];

const TABLES = Object.freeze([
  'privatization_extra_beds', 'privatization_property_nights', 'privatization_properties', 'privatizations',
]);

module.exports = { MIGRATIONS, TABLES };
