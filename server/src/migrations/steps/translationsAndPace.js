/**
 * The translation catalogue, the booking pace table and the breakfast fallback marks.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */

function runTranslationsAndPace(db) {
  // ---------- TRANSLATION CATALOGUE ----------
  // specs/site/translation-catalogue.md §5. Two tables rather than a column per language, so a third
  // language is data and never a migration (rule 17). `translation_values` cascades: a retired entry
  // never leaves orphaned translations behind.
  db.exec(`
  CREATE TABLE IF NOT EXISTS translation_entries (
    entryKey   TEXT PRIMARY KEY,
    kind       TEXT NOT NULL,
    sourceId   INTEGER,
    sourceText TEXT NOT NULL,
    seenAt     TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS translation_values (
    entryKey     TEXT NOT NULL,
    lang         TEXT NOT NULL,
    text         TEXT NOT NULL,
    sourceAtTime TEXT NOT NULL,
    PRIMARY KEY (entryKey, lang),
    FOREIGN KEY (entryKey) REFERENCES translation_entries(entryKey) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_translation_values_lang ON translation_values(lang);
`);

  // One-shot: move `options.titleEn` / `resources.nameEn` into the catalogue and drop them. The whole
  // thing runs in ONE transaction, deliberately — the migration verifies that every legacy value can be
  // read back before it drops anything, and a throw there rolls the drop back and leaves the columns in
  // place for the next boot to retry.
  {
    const migrationName = 'translation_catalogue_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runTranslationCatalogueMigration } = require('../../domains/emails/models/translationCatalogueMigration');
      db.transaction(() => {
        runTranslationCatalogueMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      })();
    }
  }

  // Rule 1 — the catalogue reconciles itself with the sources on every boot. Idempotent, and cheap: it
  // is one pass over ~60 short labels. The export and the summary refresh again before they answer, so
  // the file the operator downloads is current even for an option created minutes ago.
  try {
    const { collectSources, isCoreKey } = require('../../domains/emails/utils/translationCollector');
    const { applyDefaultTranslations } = require('../../domains/emails/models/translationCatalogueMigration');
    const catalogue = require('../../domains/emails/models/translationsModel').create(db);
    // Plugins are not registered yet at this point: what they declared is theirs to refresh, never to remove here.
    catalogue.collect(collectSources(db), { keep: (entryKey) => !isCoreKey(entryKey) });
    applyDefaultTranslations(catalogue);
  } catch (err) {
    // A catalogue that could not be refreshed must not stop the server: every label still has its
    // French, which is what a missing translation falls back to anyway (rule 14).
    console.warn('[translations] collecte au démarrage impossible :', err.message);
  }

  // ---------- BOOKING PACE (specs/pricing/booking-pace.md §5) ----------
  // A stay deleted by an approved iCal cancellation keeps counting « on the books » on the dates it was:
  // icalCancellationModel.approve writes it here, in the same transaction as the DELETE. The booking date
  // of a reservation is its `createdAt`, hence the index. Additive, starts empty.
  db.exec(`
  CREATE TABLE IF NOT EXISTS booking_pace_cancellations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    propertyId INTEGER,
    startDate TEXT NOT NULL,
    endDate TEXT NOT NULL,
    totalSejour REAL NOT NULL DEFAULT 0,
    reservationCreatedAt TEXT,
    cancelledAt TEXT NOT NULL DEFAULT (datetime('now')),
    createdAt TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_booking_pace_cancellations_property ON booking_pace_cancellations(propertyId)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_reservations_createdAt ON reservations(createdAt)');

  // ---------- BREAKFAST FALLBACK « PRÉPARÉ » MARKS (specs/options/breakfast-option-planning-card.md) ----------
  // A breakfast served without chosen mornings (site/API booking, property default) shows a card every
  // morning but has no stored occurrence to carry its « préparé » flag: the flag lives here, one row per
  // reservation and morning. Additive, starts empty.
  db.exec(`
  CREATE TABLE IF NOT EXISTS breakfast_fallback_done (
    reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (reservationId, date)
  )
`);
}

module.exports = { run: runTranslationsAndPace };
