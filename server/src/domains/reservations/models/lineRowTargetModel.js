/**
 * SQL moved out of server/src/domains/reservations/utils/lineRowTarget.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function pragmaTableInfo(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all();
}

function updateLineIdSequenceLast(db, table) {
  return db.prepare('UPDATE line_id_sequence SET last = last + 1 WHERE tbl = ?').run(table);
}

function findLineIdSequenceByTbl(db, table) {
  return db.prepare('SELECT last FROM line_id_sequence WHERE tbl = ?').get(table);
}

module.exports = {
  pragmaTableInfo,
  updateLineIdSequenceLast,
  findLineIdSequenceByTbl,
};
