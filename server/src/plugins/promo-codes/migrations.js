/**
 * The tables of the promo codes (specs/site/promo-codes.md §5): the codes, what each one is good for (a kind, all its items or a selection) and its uses
 * (held at the request, confirmed when it became real, released when it was abandoned). The discount a transaction carries is stored on that transaction, never read from here.
 */

const TABLES = ['promo_code_uses', 'promo_code_targets', 'promo_codes'];

const MIGRATIONS = [{
  name: 'tables_v1',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS promo_codes (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        code      TEXT NOT NULL UNIQUE,
        mode      TEXT NOT NULL CHECK (mode IN ('percent', 'amount')),
        value     REAL NOT NULL CHECK (value > 0),
        startsAt  TEXT NOT NULL,
        endsAt    TEXT NOT NULL,
        maxUses   INTEGER CHECK (maxUses IS NULL OR maxUses >= 1),
        note      TEXT NOT NULL DEFAULT '',
        disabled  INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS promo_code_targets (
        id     INTEGER PRIMARY KEY AUTOINCREMENT,
        codeId INTEGER NOT NULL REFERENCES promo_codes(id) ON DELETE CASCADE,
        kind   TEXT NOT NULL,
        itemId INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_promo_code_targets_code ON promo_code_targets(codeId);
      CREATE TABLE IF NOT EXISTS promo_code_uses (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        codeId        INTEGER NOT NULL REFERENCES promo_codes(id) ON DELETE CASCADE,
        kind          TEXT NOT NULL,
        ref           TEXT NOT NULL,
        discountCents INTEGER NOT NULL CHECK (discountCents >= 0),
        state         TEXT NOT NULL CHECK (state IN ('held', 'confirmed', 'released')),
        subject       TEXT,
        at            TEXT NOT NULL,
        settledAt     TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_promo_code_uses_code ON promo_code_uses(codeId, state);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_promo_code_uses_live_ref ON promo_code_uses(ref) WHERE state != 'released';
    `);
  },
}, {
  // The operator who gave a held use back by hand (null = given back by itself).
  name: 'uses_released_by_v1',
  up: (db) => {
    if (!db.prepare('PRAGMA table_info(promo_code_uses)').all().some((c) => c.name === 'releasedBy')) db.exec('ALTER TABLE promo_code_uses ADD COLUMN releasedBy TEXT');
  },
}];

module.exports = { MIGRATIONS, TABLES };
