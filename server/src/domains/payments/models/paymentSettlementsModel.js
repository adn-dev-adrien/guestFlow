/**
 * Payment settlements model — sole DB access for `payment_settlements` / `payment_tenders`
 * (specs/payments/mixed-method-payments.md §5).
 *
 * A settlement records HOW a manual payment was made (its tender lines) and what became of an amount not
 * received. The paid flags of the target stay where they always were (`reservations.*Paid`, the group, the
 * note, the installment): the existing gesture writes them, this model writes the lines right after.
 *
 * The stay's row carries four aggregates (`splitOffBooksAmount`, `splitWaivedAmount`,
 * `splitWaivedCashAmount`, `splitShortfallDue`, euros) that every reader of the stay's money takes from the
 * row it already loads. Every write here refreshes them.
 *
 * `sync(reservationId)` is self-healing: it drops the settlements whose target is no longer paid (a bucket
 * undone, a group dissolved, a note cancelled, an installment taken back) and refreshes the aggregates. The
 * paths that un-mark a payment call it, so none of them has to know about settlements.
 *
 * API:
 *   listFor(reservationId)                     → settlements with `tenders[]` and parsed `parts[]`, oldest first
 *   prepaidTendersOf(reservationIds)           → Map<reservationId, prepaid tenders[]> in ONE statement (the dashboard's new-bookings card)
 *   findById(id)                               → one settlement, or null
 *   listForTarget(reservationId, kind, key)
 *   insert({ reservationId, targetKind, targetKey, paidDate, dueCents, shortfallCents, shortfallKind, parts, lines })
 *   replace(id, { paidDate, shortfallCents, shortfallKind, lines })
 *   removeForTarget(reservationId, kind, key)
 *   sync(reservationId)                        → { removed }
 *   syncAll()                                  → how many settlements `sync` dropped over every stay (each boot)
 *   projectedAggregates(row)                   → the four aggregates once `row` is written, or null
 *   droppedBy(row)                             → the settlements `row` (a state about to be written) would drop
 */

const { parseParts, reservationAggregates, currentCentsOf } = require('../../pricing/utils/paymentTenders');
const { syncStay: syncAllocations } = require('../utils/paymentAllocationsSync');
const { parseGroup } = require('../../pricing/utils/arrivalPaymentGroup');
const { soldeBooksShareOf } = require('../../pricing/utils/touristTaxBooksHeld');
const { parseNotes } = require('../../pricing/utils/midStayExtras');
const stayPaymentWritesModel = require('../../reservations/models/stayPaymentWritesModel');
const { exportDefaultModel } = require('../../../shared/exportDefaultModel');

const PAID_FLAG = {
  deposit: ['depositPaid', 'depositPaidCash'],
  balance: ['balancePaid', 'balancePaidCash'],
  complement: ['complementPaid', 'complementPaidCash'],
  endOfStayComplement: ['endOfStayComplementPaid', 'endOfStayComplementPaidCash'],
};

function buildModel(database) {
  const attachTenders = (rows) => {
    if (rows.length === 0) return rows;
    const ids = rows.map((r) => r.id);
    const tenders = database.prepare(`SELECT settlementId, position, method, amountCents, internal, source, ref, label, plannedBankDate, chequeNumber FROM payment_tenders
      WHERE settlementId IN (${ids.map(() => '?').join(',')}) ORDER BY settlementId, position`).all(...ids);
    return rows.map((r) => ({
      ...r,
      parts: parseParts(r.parts),
      tenders: tenders.filter((t) => t.settlementId === r.id).map(({ settlementId, ...t }) => ({ ...t, internal: Number(t.internal) })),
    }));
  };

  const listFor = (reservationId) => {
    return attachTenders(database.prepare('SELECT * FROM payment_settlements WHERE reservationId = ? ORDER BY id').all(Number(reservationId)));
  };

  const findById = (id) => {
    const row = database.prepare('SELECT * FROM payment_settlements WHERE id = ?').get(Number(id));
    return row ? attachTenders([row])[0] : null;
  };

  const listForTarget = (reservationId, kind, key) => listFor(reservationId)
    .filter((s) => s.targetKind === kind && String(s.targetKey) === String(key));

  const writeLines = (settlementId, lines) => {
    database.prepare('DELETE FROM payment_tenders WHERE settlementId = ?').run(settlementId);
    const insert = database.prepare('INSERT INTO payment_tenders (settlementId, position, method, amountCents, internal, source, ref, label, plannedBankDate, chequeNumber) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    lines.forEach((l, i) => insert.run(settlementId, i + 1, l.method, l.amountCents, l.internal ? 1 : 0, l.source || null, l.ref == null ? null : String(l.ref), l.label || null, l.plannedBankDate || null, l.chequeNumber || null));
  };

  // Whether the target's own caisse-interne flag is set: such a target is off the books whole, so only its
  // geste commercial comes off the caisse (paymentTenders.reservationAggregates).
  function targetFlagged(row, settlement) {
    if (!row) return false;
    if (settlement.targetKind === 'bucket') {
      return parseParts(settlement.parts).every((p) => PAID_FLAG[p.kind] && Number(row[PAID_FLAG[p.kind][1]] || 0) === 1);
    }
    if (settlement.targetKind === 'arrivalGroup') {
      const group = parseGroup(row.arrivalPaymentGroup);
      return Boolean(group && group.cash === 1);
    }
    if (settlement.targetKind === 'midStayNote') {
      const note = parseNotes(row.midStaySettledNotes).find((n) => String(n.id) === String(settlement.targetKey));
      return Boolean(note && Number(note.paidCash || 0) === 1);
    }
    // An installment has no caisse-interne flag: its money is always in `installmentsPaidAmount`.
    return false;
  }

  // Whether the target a settlement paid is still paid. A settlement never outlives its payment.
  function targetStillPaid(row, settlement) {
    if (!row) return false;
    if (settlement.targetKind === 'bucket') {
      return parseParts(settlement.parts).every((p) => PAID_FLAG[p.kind] && (Number(row[PAID_FLAG[p.kind][0]] || 0) === 1 || Number(row[PAID_FLAG[p.kind][1]] || 0) === 1));
    }
    if (settlement.targetKind === 'arrivalGroup') {
      const group = parseGroup(row.arrivalPaymentGroup);
      return Boolean(group && group.at === String(settlement.targetKey));
    }
    if (settlement.targetKind === 'midStayNote') {
      return parseNotes(row.midStaySettledNotes).some((n) => String(n.id) === String(settlement.targetKey));
    }
    if (settlement.targetKind === 'installment') {
      const inst = database.prepare('SELECT paid FROM reservation_installments WHERE id = ? AND reservationId = ?')
        .get(Number(settlement.targetKey), Number(settlement.reservationId));
      return Boolean(inst && Number(inst.paid) === 1);
    }
    return false;
  }

  function aggregatesOf(row, settlements) {
    const byTarget = new Map();
    for (const s of settlements) {
      const key = `${s.targetKind}:${s.targetKey}`;
      // Rule 39 — the target is read at what it is worth now: a bucket whose amount moved since is owed or overpaid.
      if (!byTarget.has(key)) byTarget.set(key, { settlements: [], flagged: targetFlagged(row, s), currentCents: currentCentsOf(parseParts(s.parts), row) });
      byTarget.get(key).settlements.push(s);
    }
    return reservationAggregates([...byTarget.values()]);
  }

  function refreshAggregates(reservationId, row, settlements) {
    const agg = aggregatesOf(row, settlements);
    stayPaymentWritesModel.updateReservationsSplitOffBooksAmount(database, agg.splitOffBooksAmount, agg.splitWaivedAmount, agg.splitWaivedCashAmount, agg.splitShortfallDue, Number(reservationId));
    // The solde's OWN share, as the journal reads it (`bookedShareOf(…, 'balance')`): a split complement never moves the solde's commission (accounting-books rule 26).
    stayPaymentWritesModel.updateReservationsSplitSoldeBooksShare(database, soldeBooksShareOf({ ...row, balancePaidCash: 0 }, settlements), Number(reservationId));
    return agg;
  }

  // The aggregates the stay would carry once `row` (a hypothetical state: a mark taken back) is written: only the
  // settlements whose target stays paid count.
  function projectedAggregates(row) {
    if (!row || row.id == null) return null;
    return aggregatesOf(row, listFor(row.id).filter((s) => targetStillPaid(row, s)));
  }

  // The settlements a written state (`row`, a hypothetical: a mark taken back, a group dissolved, a note cancelled)
  // would drop: their target no longer paid, or one of the buckets they paid no longer paid.
  function droppedBy(row) {
    if (!row || row.id == null) return [];
    return listFor(row.id).filter((s) => !targetStillPaid(row, s) || parseParts(s.parts)
      .some((p) => PAID_FLAG[p.kind] && Number(row[PAID_FLAG[p.kind][0]] || 0) !== 1 && Number(row[PAID_FLAG[p.kind][1]] || 0) !== 1));
  }

  function sync(reservationId) {
    let removed = 0;
    database.transaction(() => {
      const row = database.prepare('SELECT * FROM read_reservations WHERE id = ?').get(Number(reservationId));
      const settlements = listFor(reservationId);
      const kept = [];
      for (const s of settlements) {
        if (targetStillPaid(row, s)) kept.push(s);
        else {
          database.prepare('DELETE FROM payment_settlements WHERE id = ?').run(s.id);
          removed += 1;
        }
      }
      if (row) refreshAggregates(reservationId, row, kept);
      // Rule 74 — the payment allocations follow every write that can move a payment (this `sync` runs after each of them).
      syncAllocations(database, reservationId);
    })();
    return { removed };
  }

  // Rule 48 — `sync` on every stay that holds a settlement (the boot's pass). Returns how many it dropped.
  function syncAll() {
    return database.prepare('SELECT DISTINCT reservationId FROM payment_settlements').all()
      .reduce((total, { reservationId }) => total + sync(reservationId).removed, 0);
  }

  function insert({ reservationId, targetKind, targetKey, paidDate, dueCents, shortfallCents = 0, shortfallKind = null, parts = [], lines }) {
    let id;
    database.transaction(() => {
      id = Number(database.prepare(`INSERT INTO payment_settlements (reservationId, targetKind, targetKey, paidDate, dueCents, shortfallCents, shortfallKind, parts)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(Number(reservationId), targetKind, String(targetKey), paidDate, dueCents,
        shortfallCents, shortfallCents > 0 ? shortfallKind : null, JSON.stringify(parts)).lastInsertRowid);
      writeLines(id, lines);
    })();
    sync(reservationId);
    return id;
  }

  function replace(id, { paidDate, shortfallCents = 0, shortfallKind = null, lines }) {
    const current = findById(id);
    if (!current) return null;
    database.transaction(() => {
      database.prepare(`UPDATE payment_settlements SET paidDate = ?, shortfallCents = ?, shortfallKind = ?, updatedAt = datetime('now') WHERE id = ?`)
        .run(paidDate, shortfallCents, shortfallCents > 0 ? shortfallKind : null, Number(id));
      writeLines(Number(id), lines);
    })();
    sync(current.reservationId);
    return findById(id);
  }

  function removeByIds(reservationId, ids) {
    const remove = database.prepare('DELETE FROM payment_settlements WHERE reservationId = ? AND id = ?');
    database.transaction(() => { for (const id of ids) remove.run(Number(reservationId), Number(id)); })();
    sync(reservationId);
  }

  function removeForTarget(reservationId, kind, key) {
    database.prepare('DELETE FROM payment_settlements WHERE reservationId = ? AND targetKind = ? AND targetKey = ?')
      .run(Number(reservationId), kind, String(key));
    sync(reservationId);
  }

  // One statement whatever the number of stays (heavy-endpoints budget): the prepaid tenders still recorded, per stay.
  const prepaidTendersOf = (reservationIds) => {
    const ids = reservationIds.map(Number);
    const byStay = new Map(ids.map((id) => [id, []]));
    database.prepare(`SELECT s.reservationId, t.method, t.amountCents, t.label FROM payment_tenders t JOIN payment_settlements s ON s.id = t.settlementId
      WHERE t.method = 'prepaid' AND s.reservationId IN (${ids.map(() => '?').join(',')}) ORDER BY s.id, t.position`).all(...ids)
      .forEach(({ reservationId, ...tender }) => byStay.get(reservationId).push(tender));
    return byStay;
  };

  return { listFor, prepaidTendersOf, findById, listForTarget, insert, replace, removeForTarget, removeByIds, sync, syncAll, projectedAggregates, droppedBy };
}

exportDefaultModel(module, buildModel, () => require('../../../database'));
