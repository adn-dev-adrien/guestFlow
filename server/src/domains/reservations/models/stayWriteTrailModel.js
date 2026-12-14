/**
 * SQL moved out of server/src/domains/reservations/utils/stayWriteTrail.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function createSchema(db) {
  return db.exec(`
    CREATE TEMP TABLE IF NOT EXISTS stay_writes (seq INTEGER PRIMARY KEY, id INTEGER, before TEXT, after TEXT);
    CREATE TEMP TRIGGER IF NOT EXISTS stay_writes_trail AFTER UPDATE OF updatedAt ON main.reservations
    WHEN OLD.updatedAt IS NOT NEW.updatedAt
    BEGIN INSERT INTO stay_writes (id, before, after) VALUES (OLD.id, OLD.updatedAt, NEW.updatedAt); END;
  `);
}

function prepareSelectStayWrites(db) {
  return db.prepare('SELECT seq, id, before, after FROM stay_writes ORDER BY seq');
}

function prepareSelectStayWrites2(db) {
  return db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM stay_writes');
}

function prepareDeleteStayWrites(db) {
  return db.prepare('DELETE FROM stay_writes');
}

module.exports = {
  createSchema,
  prepareSelectStayWrites,
  prepareSelectStayWrites2,
  prepareDeleteStayWrites,
};
