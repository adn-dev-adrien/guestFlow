/**
 * « Régler ma note » — what the guest can pay from Mon séjour, and what its card payment settles
 * (specs/sas/arrival-sas-rework.md rules 30-33, 35). Money logic, so it lives here and not in the guest app plugin.
 *
 *   payableOf(model, reservationId)  → { complement: { amount, lines } | null, sales: [{ key, label, quantity, amount }], total, note }
 *                                      the arrival complement still owed, pending or deferred to the check-out (rules 7, 44) + the mid-stay remainder (mid-stay-notes rule 9); nothing
 *                                      before the arrival SAS is done, nothing for the sales once the end-of-stay complement is collected or typed by hand;
 *                                      `note`: the purchases left to pay, payable by card or not
 *   settle(model, db, reservationId, snapshot, { paidDate, source, ref, reference })
 *                                    → { settledCents, owedCents, complementSettled, noteId }
 *                                      what the paid link settles: the complement is collected by card, the sales become ONE settled mid-stay note
 *                                      (method card). What the stay no longer asks (lines cancelled since the link was minted) is `owedCents`.
 */

const { pendingOf } = require('./pendingStayItems');
const { parseNotes } = require('../../pricing/utils/midStayExtras');
const { departureDueOf, salesOf } = require('./departureDue');
const { roundMoneyOrZero: round2, toCents } = require('../../../shared/money');
const stayNoteSettlementModel = require('../models/stayNoteSettlementModel');

function payableOf(model, reservationId) {
  const row = model.getByIdWithDetails(Number(reservationId));
  const none = { complement: null, sales: [], total: 0, note: 0 };
  if (!row || row.kind !== 'reservation' || !row.arrivalSasDoneAt) return none;
  const owed = pendingOf(row, { detailOf: (r) => model.arrivalComplementDetailOf(r) });
  const complement = owed.complement || owed.deferred;
  // Rule 44 — an end-of-stay total typed by hand is no sum of its lines: paying them would leave the typed amount due, so it is settled at the desk.
  const adjusted = row.endOfStayComplementAmountOverride != null && row.endOfStayComplementAmountOverride !== '';
  const sales = adjusted ? [] : salesOf(row);
  const total = round2((complement ? complement.amount : 0) + sales.reduce((sum, l) => sum + l.amount, 0));
  return { complement, sales, total, note: departureDueOf(row).note };
}

function settle(model, db, reservationId, snapshot, {
  paidDate, source, ref, reference = null,
}) {
  const out = { settledCents: 0, owedCents: 0, complementSettled: false, noteId: null };
  const now = payableOf(model, reservationId);
  const run = db.transaction(() => {
    const asked = snapshot.complement ? toCents(snapshot.complement.amount) : 0;
    if (asked > 0 && now.complement && toCents(now.complement.amount) <= asked && model.settleArrivalComplement(reservationId, { mode: 'card', date: paidDate })) {
      out.complementSettled = true;
      out.settledCents += toCents(now.complement.amount);
    }
    const remaining = new Map(now.sales.map((l) => [l.key, l.amount]));
    const items = [];
    for (const line of (snapshot.sales || [])) {
      const take = Math.min(round2(line.amount), remaining.get(line.key) || 0);
      if (take > 0) {
        items.push({ key: line.key, amount: take });
        remaining.set(line.key, round2(remaining.get(line.key) - take));
      }
    }
    if (items.length) {
      let note = null;
      try {
        note = model.settleMidStayNote(reservationId, { items, cash: false });
      } catch (err) {
        if (!['END_OF_STAY_SETTLED', 'NOTE_EMPTY', 'NOTE_AMOUNT_INVALID'].includes(err && err.code)) throw err;
      }
      if (note) {
        const notes = parseNotes(stayNoteSettlementModel.findReservationsById(db, reservationId).midStaySettledNotes)
          .map((n) => (Number(n.id) === Number(note.id) ? {
            ...n, ...(paidDate ? { paidDate } : {}), source, ref: String(ref || ''), method: 'card', ...(reference ? { reference: String(reference) } : {}),
          } : n));
        stayNoteSettlementModel.updateReservationsMidStaySettledNotes(db, JSON.stringify(notes), reservationId);
        out.noteId = note.id;
        out.settledCents += toCents(note.total);
      }
    }
  });
  run();
  return out;
}

module.exports = { payableOf, settle, toCents };
