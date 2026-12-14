/**
 * What a split payment puts on the books, read from its settlements (specs/payments/mixed-method-payments.md rules 18, 26, 39): the share of a bucket the
 * books carry. One reading for the journal (`accountingOutput`) and for the tourist tax a paid solde holds on the books (`touristTaxBooksHeld`).
 */

const { settlementFigures, targetFigures, currentCentsOf } = require('../../../payments/utils/paymentTenders');

// Rule 39 — each settlement's target, read at what it is worth now (`paymentTenders.targetFigures`).
function targetReader(settlements, row) {
  const byTarget = new Map();
  for (const s of settlements || []) {
    const key = `${s.targetKind}:${s.targetKey}`;
    if (!byTarget.has(key)) byTarget.set(key, []);
    byTarget.get(key).push(s);
  }
  const figures = new Map();
  return (settlement) => {
    const key = `${settlement.targetKind}:${settlement.targetKey}`;
    if (!figures.has(key)) {
      const list = byTarget.get(key) || [settlement];
      figures.set(key, targetFigures(list, { currentCents: currentCentsOf(list[0].parts, row) }));
    }
    return figures.get(key);
  };
}

/**
 * What one settlement puts on the books (rules 18, 26, 39): its lines on the books and its booked geste, both
 * scaled by what still stands of them once the target's amount moved, and the share of the target's entries
 * that carries them. The entries are built at the target's current amount, so the share is taken over it: a
 * rise not yet collected books nothing, a fall books what is still owed of the money received.
 */
function bookedFigures(settlement, target) {
  const f = settlementFigures(settlement);
  // A prepaid line is not an encaissement of this stay: its own sale was (specs/gift-vouchers/gift-vouchers.md rule 42).
  const booksCents = f.collectedCents * target.receivedFactor;
  const bookedWaivedCents = f.bookedWaivedCents * target.waivedFactor;
  const base = target.currentCents;
  return { booksCents, bookedWaivedCents, share: base > 0 ? (booksCents + bookedWaivedCents) / base : 0 };
}

// The share of a bucket the books carry, all its settlements together; 1 when it was not split.
function bookedShareOf(settlements, bucket, row) {
  const mine = (settlements || []).filter((s) => (s.parts || []).some((p) => p.kind === bucket));
  if (mine.length === 0) return 1;
  const targetOf = targetReader(settlements, row);
  return mine.reduce((sum, s) => sum + bookedFigures(s, targetOf(s)).share, 0);
}

module.exports = { targetReader, bookedFigures, bookedShareOf };
