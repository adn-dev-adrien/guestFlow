/**
 * RECEIPT LINE SPLITS — the sale lines a stay's receipts of one day are cut over, frozen when the money is taken
 * (specs/pricing/pricing-components.md §3 rule 99, stabilisation loop t1 B-4; completes rule 63 as amended by R2-5).
 *
 * The VAT cut of a receipt on a stay the sale-line readers serve weighs the VAT classes of a family by the stay's sale lines
 * (`receiptLineCut.cutReceipt`). Read from the CURRENT lines, a paid line removed or offered later would re-cut a month already
 * declared. So the lines are frozen per (stay, payment day) by `paymentAllocationsSync.syncStay`, which runs the first time the stay's allocations are read
 * after a payment marked it dirty (`payment_allocations_dirty` → `flushDirty`; loop t2 B2-6):
 *
 *   - a day is frozen the first time a payment dated that day is seen, with the lines sold by that day as they stand
 *     (`[{ ref, kind, vatClass, totalCents }]`, the fields the cut reads);
 *   - while that day is TODAY the row follows the lines (a second payment of the day after a sale of the day is cut over it, as before);
 *   - once the day is past, the row never changes: the journal reads it for every receipt of that day;
 *   - a day that no longer holds any payment (a receipt unticked) loses its row, so a payment dated that day again is frozen afresh.
 *
 * Only stays with `readsSaleLines = 1`: a stay booked before 4.2.0 is never frozen and its months never move (owner 2026-11-15).
 * A day with no row (a receipt taken before this table existed) is cut over the current lines sold by its day, exactly as before.
 *
 *   freezeStay(db, stay, paidDays, { today, linesOf })   → rows written or removed
 * The journal reads the rows through its own read model (accounting-export `accountingModel.frozenSplitsOf`, `receiptCutOf`).
 */
const { readsSaleLines } = require('../../reservations/utils/saleLinesReaders');
const { localIsoDate, todayIso } = require('../../../shared/localDate');

const receiptLineSplitsModel = require('../models/receiptLineSplitsModel');
const { TABLE } = receiptLineSplitsModel;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const soldBy = (day) => (line) => !line.soldAt || localIsoDate(new Date(line.soldAt)) <= day;
const frozenLine = (line, withMoment = false) => ({
  ref: line.ref || null, kind: line.kind, vatClass: line.vatClass || null, totalCents: Math.round(Number(line.totalCents || 0)),
  // Cancellation-insurance rule 36 — the split of a processor-priced line freezes with it (a line without one writes the same bytes as before).
  ...(line.optionsShareCents != null ? { optionsShareCents: Math.round(Number(line.optionsShareCents)) } : {}),
  // A stay holding a split line also freezes the moment each line is collected (the receipt weighs only what its moment collects); any other stay writes the same bytes as before.
  ...(withMoment && line.collectAt ? { collectAt: line.collectAt } : {}),
  ...(line.insurancePremiumCents != null ? { insurancePremiumCents: Math.round(Number(line.insurancePremiumCents)), insuranceMarginVatRate: Number(line.insuranceMarginVatRate) || 0 } : {}),
});

// null when the stay cannot be read as a sale: nothing is frozen then, the day keeps the fallback cut.
const defaultLinesOf = (id) => {
  const detail = require('../../reservations/utils/extraSale').saleDetailOf(id);
  return detail && Array.isArray(detail.lines) ? detail.lines : null;
};

// Reading the sale detail may flush the stay's allocations again: a stay already being frozen is not frozen twice.
const inProgress = new Set();

function freezeStay(db, stay, paidDays, { today = todayIso(), linesOf = defaultLinesOf } = {}) {
  if (!stay || !readsSaleLines(stay)) return 0;
  const days = new Set([...paidDays].map((day) => String(day || '').slice(0, 10)).filter((day) => DAY.test(day)));
  const stored = receiptLineSplitsModel.storedByDay(db, stay.id);
  let changed = 0;
  for (const day of stored.keys()) {
    if (!days.has(day)) changed += receiptLineSplitsModel.deleteDay(db, stay.id, day);
  }
  const wanted = [...days].filter((day) => !stored.has(day) || day === today);
  if (!wanted.length) return changed;
  if (inProgress.has(stay.id)) return changed;
  let lines;
  inProgress.add(stay.id);
  try { lines = linesOf(stay.id); } catch { lines = null; } finally { inProgress.delete(stay.id); }
  if (!Array.isArray(lines)) return changed;
  const write = receiptLineSplitsModel.writeStatement(db);
  for (const day of wanted) {
    const sold = lines.filter(soldBy(day));
    const withMoment = sold.some((line) => line.insurancePremiumCents != null);
    const json = JSON.stringify(sold.map((line) => frozenLine(line, withMoment)));
    if (stored.get(day) === json) continue;
    changed += write.run(stay.id, day, json, new Date().toISOString()).changes;
  }
  return changed;
}

module.exports = { freezeStay, TABLE };
