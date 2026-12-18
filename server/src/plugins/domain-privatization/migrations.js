/**
 * The plugin's own tables (specs/reservations/domain-privatization.md §5). Nothing in `database.js`: removing the plugin leaves the core schema as it was.
 */

const MIGRATIONS = [{
  name: 'tables_v1',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS privatizations (
        reservationId INTEGER PRIMARY KEY REFERENCES reservations(id) ON DELETE CASCADE,
        createdAt TEXT NOT NULL DEFAULT (datetime('now')),
        mode TEXT NOT NULL DEFAULT 'privatization',
        placementByHand INTEGER NOT NULL DEFAULT 0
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
        babyBeds INTEGER,
        doubleBeds INTEGER,
        singleBeds INTEGER,
        extraGuestSurchargeOffered INTEGER NOT NULL DEFAULT 0,
        touristTaxDeclaredRow TEXT,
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
  // specs/tech/prune-run-migrations.md rule 10 — the earlier entries (mode, baby beds, linen beds, party by hand, surcharge offered, declared row) are folded into the CREATE above;
  // a database older than the newest of them is refused: the plugin stays off until GuestFlow v4.32.0 has been installed.
  name: 'release_floor_v4_32_0',
  up: (db) => {
    if (!db.prepare('PRAGMA table_info(privatization_properties)').all().some((c) => c.name === 'touristTaxDeclaredRow')) {
      throw new Error('domain-privatization : base antérieure à domain-privatization 1.6.12 (privatization_properties.touristTaxDeclaredRow) — installer d\'abord GuestFlow v4.32.0');
    }
  },
}];

const TABLES = Object.freeze([
  'privatization_extra_beds', 'privatization_property_nights', 'privatization_properties', 'privatizations',
]);

module.exports = { MIGRATIONS, TABLES };
