/**
 * PAYMENT ALLOCATIONS — the live writers (specs/pricing/pricing-components.md §3 rule 74).
 *
 * `payment_allocations` says which payment covered which line. The boot backfill wrote it from the stored columns; from then
 * on the application writes it as money moves: every path that ticks, unticks or edits a payment (an acompte, a solde, a
 * complement, an end of stay, a mid-stay note, an installment, a split payment, a refund) calls `syncStay` in its own
 * transaction, and the allocations of the stay are rebuilt from what the stay now stores, by the same function the backfill
 * runs (`legacyAllocations` with the stay-level option). One function, so the backfill and the live write cannot disagree.
 *
 * A trigger-fed table (`payment_allocations_dirty`) is the net under the explicit calls: any write to the columns the
 * allocations read marks the stay, whoever wrote it (a plugin, a script, a statement this module does not know about), and the
 * reader of the allocations flushes the mark first. A path that forgot its call is therefore late, never wrong.
 *
 *   syncStay(db, id)        rebuild the payment rows and the refund rows of one stay; returns the rows changed. On a stay the sale-line
 *                           readers serve it also freezes the lines each payment day is cut over (`receiptLineSplits`, rule 99)
 *   flushDirty(db, [id])    sync every marked stay (or one); returns the stays synced
 *   ensureTriggers(db)      the dirty table and its triggers (idempotent)
 *
 * Pure SQL and `legacyAllocations`: no clock, no HTTP.
 */
const { toCents: cents } = require('../../../shared/money');
const { legacyAllocations } = require('../../pricing/utils/pricing/legacyAllocations');
const { extraLineKey, parseNotes, parseDetail } = require('../../pricing/utils/pricing/storedLines');
const { keyLines, lineRef } = require('../../pricing/utils/pricing/lineKeys');
const { readComplementPaidSplit } = require('../../reservations/utils/complementPaidSplit');
const { parseRemovedLineContribs } = require('../../reservations/utils/removedLineContribs');
const { notDepartureCharge } = require('../../reservations/utils/departureChargeLines');
const paymentAllocationsSyncModel = require('../models/paymentAllocationsSyncModel');

const hasTable = (db, name) => Boolean(paymentAllocationsSyncModel.findSqliteMasterByTypeAndName(db, name));
const parseJson = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
const columnsOf = (db, table) => new Set(paymentAllocationsSyncModel.pragmaTableInfo(db, table).map((c) => c.name));

// The reservation columns the allocations read: a write to any of them marks the stay.
const WATCHED = [
  'depositPaid', 'depositPaidCash', 'depositPaidDate', 'depositAmount', 'balancePaid', 'balancePaidCash', 'balancePaidDate', 'balanceAmount',
  'complementPaid', 'complementPaidCash', 'complementPaidDate', 'complementAmount', 'complementPaidSplit',
  'endOfStayComplementPaid', 'endOfStayComplementPaidCash', 'endOfStayComplementPaidDate', 'endOfStayComplementAmount', 'endOfStayComplementDetail',
  'midStaySettledNotes', 'removedLineContribs',
  'accommodationAcompteContribTtc', 'accommodationSoldeContribTtc', 'touristTaxAcompteContribTtc', 'touristTaxSoldeContribTtc',
];

function ensureTriggers(db) {
  if (!hasTable(db, 'reservations') || !hasTable(db, 'payment_allocations')) return;
  paymentAllocationsSyncModel.createTablePaymentAllocationsDirty(db);
  const present = columnsOf(db, 'reservations');
  const watched = WATCHED.filter((name) => present.has(name));
  if (watched.length) {
    paymentAllocationsSyncModel.createTriggerTrgAllocDirtyStayUpdated(db, watched.join(', '));
  }
  const mark = (table, column, events) => {
    if (!hasTable(db, table) || !columnsOf(db, table).has(column)) return;
    for (const event of events) {
      const row = event === 'DELETE' ? 'OLD' : 'NEW';
      paymentAllocationsSyncModel.createTriggerTrgAllocDirty(db, table, event.toLowerCase(), event, row, column);
    }
  };
  mark('reservation_installments', 'reservationId', ['INSERT', 'UPDATE', 'DELETE']);
  mark('payment_settlements', 'reservationId', ['INSERT', 'UPDATE', 'DELETE']);
  mark('reservation_refunds', 'reservationId', ['INSERT', 'UPDATE', 'DELETE']);
  for (const table of ['reservation_options', 'reservation_resources', 'reservation_custom_options']) {
    mark(table, 'reservationId', ['INSERT', 'DELETE']);
  }
}

// Whether the legacy books route the stay's tourist tax to the arrival complement: collected by us on arrival (the platform's
// own mode says it does not collect the tax) or forced there. Read from the platform's mode, never from its name.
function taxRoutedToComplement(db, stay) {
  const { resolveGlobalPlatformTaxRow } = require('../../reservations/models/pricingInputModel');
  const mode = require('../../catalogue/utils/platformTaxMode').modeRowOfSnapshot(stay.touristTaxModeSnapshot) || resolveGlobalPlatformTaxRow(db, stay.platform);
  const collectedOnArrival = Number(stay.touristTaxTotal || 0) > 0 && mode != null && Number(mode.c) === 0;
  return collectedOnArrival || Number(stay.touristTaxInComplement || 0) === 1;
}

/** The payment rows the stay's stored columns describe: `[{ paymentRef, lineRef, amountCents, at, books }]`. */
function paymentRowsOfStay(db, stay, { stayLevel = true } = {}) {
  const has = (name) => hasTable(db, name);
  // Rule 85: an article's first line keeps the key `opt:<id>` / `res:<id>` the stored notes and details were written with; a later sale is named by its ref.
  // Loop t5 S5-4 — the keys are given over every line, offered ones included: an offered first line keeps `opt:<id>`, so the note that paid it
  // never names the article's next line (which then read « Payée » with the offered line's money).
  const refKeyed = (table, rows) => keyLines(table, rows).filter(({ row }) => Number(row.offered || 0) === 0)
    .map(({ row: { offered, ...row }, key }) => ({ ref: lineRef(table, row.lineId), key, ...row }));
  const lines = [
    ...refKeyed('reservation_options', paymentAllocationsSyncModel.listReservationOptionsByReservationId(db, stay.id)),
    ...refKeyed('reservation_resources', paymentAllocationsSyncModel.listReservationResourcesByReservationId(db, stay.id)),
    ...paymentAllocationsSyncModel.listReservationCustomOptionsByReservationId(db, notDepartureCharge(db), stay.id)
      .map((r) => ({ ref: `line:reservation_custom_options:${r.lineId}`, key: extraLineKey({ isCustom: true, description: r.description }), ...r })),
  ];
  const stayLines = { accommodation: null, touristTax: null };
  if (has('reservation_stay_lines')) {
    for (const row of paymentAllocationsSyncModel.listReservationStayLinesByReservationId(db, stay.id)) stayLines[row.kind] = `line:reservation_stay_lines:${row.id}`;
  }
  return legacyAllocations({
    reservation: stay,
    lines,
    stayLines,
    removed: parseRemovedLineContribs(stay.removedLineContribs),
    complementSplit: readComplementPaidSplit(stay),
    endOfStayDetail: parseDetail(stay.endOfStayComplementDetail),
    notes: parseNotes(stay.midStaySettledNotes),
    installments: has('reservation_installments')
      ? paymentAllocationsSyncModel.listReservationInstallmentsByReservationId(db, stay.id).map((r) => ({ ...r, paidSplit: parseJson(r.paidSplit) })) : [],
    settlements: has('payment_settlements')
      ? paymentAllocationsSyncModel.listPaymentSettlementsByReservationId(db, stay.id).map((s) => ({
        ...s,
        parts: parseJson(s.parts) || [],
        tenders: has('payment_tenders') ? paymentAllocationsSyncModel.listPaymentTendersBySettlementId(db, s.id) : [],
      })) : [],
    stayLevel: stayLevel ? { taxRoutedToComplement: taxRoutedToComplement(db, stay) } : null,
  });
}

/**
 * The refund rows of a stay: one negative row per (refund, line), the requalification avoir and the withheld commission
 * left out (they move no money, Q-B6). `paymentRef` stays NULL: no payment is derivable from a refund (Q-B5).
 */
function refundRowsOfStay(db, reservationId) {
  if (!hasTable(db, 'reservation_refunds') || !hasTable(db, 'reservation_refund_lines') || !columnsOf(db, 'reservation_refund_lines').has('lineRef')) return [];
  const rows = [];
  for (const refund of paymentAllocationsSyncModel.listReservationRefundsByReservationIdAndMethod(db, reservationId)) {
    const byLine = new Map();
    for (const line of paymentAllocationsSyncModel.listReservationRefundLinesByRefundId(db, refund.id)) {
      const key = line.lineRef || '';
      byLine.set(key, (byLine.get(key) || 0) + (line.amountCents != null ? Number(line.amountCents) : cents(line.amountTtc)));
    }
    for (const [lineRef, amount] of byLine) {
      if (amount > 0) rows.push({ paymentRef: null, lineRef: lineRef || null, amountCents: -amount, at: refund.refundDate, refundId: refund.id, books: refund.method === 'internal' ? 0 : 1 });
    }
  }
  return rows;
}

/** `Map(lineKey → lineRef | null)` of a stay: an article's first line under its legacy key, a later one under its own ref (rule 85); null when two custom lines share a label (rule 79). */
function lineRefsByKey(db, reservationId) {
  const byKey = new Map();
  const push = (key, ref) => { if (key) byKey.set(key, byKey.has(key) ? null : ref); };
  for (const { row, key } of keyLines('reservation_options', paymentAllocationsSyncModel.listReservationOptionsLineIdOptionIdByReservationId(db, reservationId))) push(key, lineRef('reservation_options', row.lineId));
  for (const { row, key } of keyLines('reservation_resources', paymentAllocationsSyncModel.listReservationResourcesLineIdResourceIdByReservationId(db, reservationId))) push(key, lineRef('reservation_resources', row.lineId));
  for (const row of paymentAllocationsSyncModel.listReservationCustomOptionsLineIdDescriptionByReservationId(db, notDepartureCharge(db), reservationId)) push(extraLineKey({ isCustom: true, description: row.description }), `line:reservation_custom_options:${row.lineId}`);
  if (hasTable(db, 'reservation_stay_lines')) {
    for (const row of paymentAllocationsSyncModel.listReservationStayLinesByReservationId(db, reservationId)) push(row.kind, `line:reservation_stay_lines:${row.id}`);
  }
  return byKey;
}

const keyOf = (row) => `${row.paymentRef || ''}|${row.lineRef || ''}|${row.refundId || 0}`;

function reconcile(db, documentRef, kind, desired) {
  const existing = paymentAllocationsSyncModel.listPaymentAllocationsByDocumentRefAndKind(db, documentRef, kind);
  const wanted = new Map(desired.map((row) => [keyOf(row), row]));
  const update = paymentAllocationsSyncModel.prepareUpdatePaymentAllocationsAmountCents(db);
  const remove = paymentAllocationsSyncModel.prepareDeletePaymentAllocationsById(db);
  const insert = paymentAllocationsSyncModel.prepareInsertPaymentAllocations(db);
  let changed = 0;
  const seen = new Set();
  for (const row of existing) {
    const key = keyOf(row);
    const want = wanted.get(key);
    if (!want) { changed += remove.run(row.id).changes; continue; }
    seen.add(key);
    if (Number(row.amountCents) !== want.amountCents || (row.at || null) !== (want.at || null) || Number(row.books) !== Number(want.books)) {
      changed += update.run(want.amountCents, want.at || null, want.books, row.id).changes;
    }
  }
  for (const [key, row] of wanted) {
    if (!seen.has(key)) changed += insert.run(row.paymentRef || null, documentRef, row.lineRef || null, row.amountCents, kind, row.at || null, row.refundId || null, row.books).changes;
  }
  return changed;
}

/** Rebuilds the payment and refund rows of one stay from what it stores, in the caller's transaction. Returns the rows changed. */
function syncStay(db, reservationId) {
  const id = Number(reservationId);
  if (!hasTable(db, 'payment_allocations') || !Number.isInteger(id)) return 0;
  const stay = paymentAllocationsSyncModel.findReservationsById(db, id);
  if (hasTable(db, 'payment_allocations_dirty')) paymentAllocationsSyncModel.deletePaymentAllocationsDirtyByReservationId(db, id);
  if (!stay || !['reservation', 'cancelled'].includes(stay.kind)) return 0;
  const documentRef = `reservation:${id}`;
  const payments = paymentRowsOfStay(db, stay);
  // Rule 99 (loop t1 B-4) — the lines each payment day is cut over are frozen with the money, on a stay the sale-line readers serve.
  require('../../finance/utils/receiptLineSplits').freezeStay(db, stay, payments.filter((row) => row.amountCents > 0).map((row) => row.at));
  const changed = reconcile(db, documentRef, 'payment', payments) + reconcile(db, documentRef, 'refund', refundRowsOfStay(db, id));
  // Accounting rule 19 (D-L2-12) — every gesture that moves a payment may leave a fallen tourist tax with no entry to carry it: settled the day of the gesture.
  require('../../pricing/utils/touristTaxFallBooking').settleTaxFall(db, id);
  return changed;
}

/** Syncs every stay a write marked (or only `reservationId`). Returns the stays synced. */
function flushDirty(db, reservationId = null) {
  if (!hasTable(db, 'payment_allocations_dirty')) return 0;
  const ids = reservationId == null
    ? paymentAllocationsSyncModel.listPaymentAllocationsDirty(db).map((r) => r.reservationId)
    : paymentAllocationsSyncModel.listPaymentAllocationsDirtyByReservationId(db, Number(reservationId)).map((r) => r.reservationId);
  for (const id of ids) syncStay(db, id);
  return ids.length;
}

/**
 * The every-boot repair of the stay-level allocations (specs/pricing/pricing-components.md rule 74; specs/tech/architecture-boundaries.md
 * rule 15): the paid buckets, notes and installments no per-line truth describes get their allocation rows. A payment already allocated
 * (by an earlier boot, or by the application itself) is never written twice, so a second run changes nothing. Needs the models for the
 * tourist-tax routing, hence `index.js` runs it once the application is up. → the rows written.
 */
function backfillStayLevelAllocations(db) {
  if (!hasTable(db, 'payment_allocations')) return 0;
  const existing = paymentAllocationsSyncModel.prepareFindPaymentAllocationOfStay(db);
  const insert = paymentAllocationsSyncModel.prepareInsertBackfilledPaymentAllocation(db);
  let changed = 0;
  for (const stay of paymentAllocationsSyncModel.listStaysOfAllocations(db)) {
    const documentRef = `reservation:${stay.id}`;
    const rows = paymentRowsOfStay(db, stay);
    const fresh = [...new Set(rows.map((row) => row.paymentRef))].filter((paymentRef) => !existing.get(documentRef, paymentRef));
    for (const row of rows.filter((r) => fresh.includes(r.paymentRef))) {
      changed += insert.run(row.paymentRef, documentRef, row.lineRef, row.amountCents, 'payment', row.at, null, row.books).changes;
    }
  }
  return changed;
}

module.exports = { backfillStayLevelAllocations, taxRoutedToComplement, lineRefsByKey, ensureTriggers, paymentRowsOfStay, refundRowsOfStay, syncStay, flushDirty, WATCHED };
