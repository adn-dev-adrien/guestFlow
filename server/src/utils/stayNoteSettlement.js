/**
 * « Régler ma note » — what the guest can pay from Mon séjour, and what its card payment settles
 * (specs/sas/arrival-sas-rework.md rules 30-33, 35). Money logic, so it lives here and not in the guest app plugin.
 *
 *   payableOf(model, reservationId)  → { complement: { amount, lines } | null, sales: [{ key, label, quantity, amount }], total }
 *                                      the pending arrival complement (rule 7) + the mid-stay remainder (mid-stay-notes rule 9); nothing
 *                                      before the arrival SAS is done, nothing for the sales once the end-of-stay complement is collected
 *   settle(model, db, reservationId, snapshot, { paidDate, source, ref, reference })
 *                                    → { settledCents, owedCents, complementSettled, noteId }
 *                                      what the paid link settles: the complement is collected by card, the sales become ONE settled mid-stay note
 *                                      (method card). What the stay no longer asks (lines cancelled since the link was minted) is `owedCents`.
 */

const { pendingOf } = require('./pendingStayItems');
const { storedMidStayLines, extraLineKey, parseNotes } = require('./midStayExtras');
const { roundMoneyOrZero: round2 } = require('./pricing/money');

const toCents = (amount) => Math.round(round2(amount) * 100);

function salesOf(row) {
  if (Number(row.endOfStayComplementPaid || 0) === 1 || Number(row.endOfStayComplementPaidCash || 0) === 1) return [];
  const byKey = new Map();
  for (const line of storedMidStayLines(row.endOfStayComplementDetail)) {
    const key = String(line.key || extraLineKey(line));
    const amount = round2(line.amount);
    if (!key || !(amount > 0)) continue;
    const prev = byKey.get(key);
    byKey.set(key, {
      key, label: (prev && prev.label) || line.label, quantity: (prev ? prev.quantity : 0) + (Number(line.qty) > 0 ? Number(line.qty) : 1), amount: round2((prev ? prev.amount : 0) + amount),
    });
  }
  return [...byKey.values()];
}

function payableOf(model, reservationId) {
  const row = model.getByIdWithDetails(Number(reservationId));
  const none = { complement: null, sales: [], total: 0 };
  if (!row || row.kind !== 'reservation' || !row.arrivalSasDoneAt) return none;
  const { complement } = pendingOf(row, { detailOf: (r) => model.arrivalComplementDetailOf(r) });
  const sales = salesOf(row);
  const total = round2((complement ? complement.amount : 0) + sales.reduce((sum, l) => sum + l.amount, 0));
  return { complement, sales, total };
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
        const notes = parseNotes(db.prepare('SELECT midStaySettledNotes FROM reservations WHERE id = ?').get(reservationId).midStaySettledNotes)
          .map((n) => (Number(n.id) === Number(note.id) ? {
            ...n, ...(paidDate ? { paidDate } : {}), source, ref: String(ref || ''), method: 'card', ...(reference ? { reference: String(reference) } : {}),
          } : n));
        db.prepare("UPDATE reservations SET midStaySettledNotes = ?, updatedAt = datetime('now') WHERE id = ?").run(JSON.stringify(notes), reservationId);
        out.noteId = note.id;
        out.settledCents += toCents(note.total);
      }
    }
  });
  run();
  return out;
}

module.exports = { payableOf, settle, toCents };
