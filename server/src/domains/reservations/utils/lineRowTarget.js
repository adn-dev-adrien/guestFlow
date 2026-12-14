/**
 * LINE ROW TARGET — the SQL that addresses ONE stored line when a writer knows an article, not a line
 * (specs/pricing/pricing-components.md §3 rule 85: the line tables have no article key, a stay may hold two rows of one article).
 *
 * `articleRowWhere(db, table, articleColumn, { sasFirst })` is a WHERE clause binding `(reservationId, articleId)` in that order, in place of
 * `reservationId = ? AND optionId = ?`. It matches the article's FIRST line (the lowest `lineId`, the one every legacy key names); with
 * `sasFirst` the line the arrival SAS wrote (`sasArrivalOrigin = 1`) wins over a line sold elsewhere. On a stay holding one row it matches
 * that row, exactly as the old clause did; a schema that predates `lineId` keeps the old clause.
 *
 * `hasLineId(db, table)` is the column probe the other line writers share.
 *
 * `nextLineId(db, table)` takes the next number of the line sequence (rule 79) for a line a caller appends (rule 85): the number is known
 * before the engine prices the line, so its key is the one it keeps after the write. A number is never given twice; a rolled-back one is just not used.
 */

const lineRowTargetModel = require('../models/lineRowTargetModel');

const cache = new WeakMap();

function hasLineId(db, table) {
  let tables = cache.get(db);
  if (!tables) { tables = new Map(); cache.set(db, tables); }
  if (!tables.has(table)) {
    let present = false;
    try { present = lineRowTargetModel.pragmaTableInfo(db, table).some((c) => c.name === 'lineId'); } catch { present = false; }
    tables.set(table, present);
  }
  return tables.get(table);
}

function articleRowWhere(db, table, articleColumn, { sasFirst = false, sasOnly = false } = {}) {
  if (!hasLineId(db, table)) return `reservationId = ? AND ${articleColumn} = ?`;
  if (sasOnly) return `lineId = (SELECT lineId FROM ${table} WHERE reservationId = ? AND ${articleColumn} = ? AND COALESCE(sasArrivalOrigin, 0) = 1 ORDER BY lineId LIMIT 1)`;
  const order = sasFirst ? 'COALESCE(sasArrivalOrigin, 0) DESC, lineId' : 'lineId';
  return `lineId = (SELECT lineId FROM ${table} WHERE reservationId = ? AND ${articleColumn} = ? ORDER BY ${order} LIMIT 1)`;
}

function nextLineId(db, table) {
  lineRowTargetModel.updateLineIdSequenceLast(db, table);
  return Number(lineRowTargetModel.findLineIdSequenceByTbl(db, table).last);
}

module.exports = { hasLineId, articleRowWhere, nextLineId };
