/**
 * Automatic confirmation of certain matches (specs/accounting/reconciliation-assisted-matching.md rules 20–21).
 *
 * After each read of the account the server confirms by itself the proposals that leave no room for doubt:
 * « sûr », one credit onto one receipt (or, for a « Paiements en ligne » credit, onto the only combination
 * of payments that makes it), each receipt's bank amount known and covered to the cent, the credit entirely
 * consumed. The write is the paid flag and the date, never a payout or an
 * amount (the writer's `auto` mode); each line is stored with `auto = 1` and no user, and « Défaire »
 * discards the pair so it is never confirmed again.
 *
 * Pure selection (`eligible`) + the run, which confirms through the controller's own write path.
 */

const { day } = require('./dates');

/** A grouped « Paiements en ligne » credit confirms alone only when no other credit's proposal carries one of its payments. */
function contested(data, p) {
  const keys = new Set(p.allocations.map((a) => `${a.reservationId}|${a.ledgerKey}`));
  return Object.values(data.byTransaction).some((slot) => [slot.proposal, ...(slot.alternatives || [])]
    .some((o) => o && o.transactionId !== p.transactionId && o.allocations.some((a) => keys.has(`${a.reservationId}|${a.ledgerKey}`))));
}

/**
 * @param {object} data the controller's computed pass (`receiptsByKey`, `byTransaction`, `txById`, `allocatedOf`)
 * @returns {{ proposal: object, pairs: object[] }[]}
 */
function eligible(data) {
  const out = [];
  const seen = new Set();
  Object.values(data.byTransaction).forEach((slot) => {
    const p = slot.proposal;
    if (!p || seen.has(p.id)) return;
    seen.add(p.id);
    if (p.confidence !== 'sur' || p.source === 'cheque-number' || p.parts || p.needsShares || p.allocations.length === 0) return;
    if (p.allocations.length > 1 && (p.source !== 'online-batch' || contested(data, p))) return;
    const tx = data.txById.get(p.transactionId);
    if (!tx) return;
    const certain = p.allocations.every((alloc) => {
      const receipt = data.receiptsByKey.get(`${alloc.reservationId}|${alloc.ledgerKey}`);
      if (!receipt || receipt.unbounded || receipt.alreadyCovered) return false;
      // cheque-planned-bank-date rule 12 — a transfer naming the stay can pay something else of the cheque's amount: a click decides.
      if (receipt.cheque && String(tx.operationType || '') !== 'cheque') return false;
      // Automatic only for a credit dated on or after checkout: before it, the stay's own payout is not due yet.
      const checkOut = receipt.reservation && String(receipt.reservation.endDate || '').slice(0, 10);
      if (checkOut && receipt.channel.startsWith('platform:') && day(tx.settledAt) < checkOut) return false;
      return receipt.needCents > 0 && alloc.amountCents === receipt.needCents;
    });
    const remaining = tx.amountCents - (data.allocatedOf.get(tx.id) || 0);
    if (!certain || p.allocations.reduce((sum, a) => sum + a.amountCents, 0) !== remaining) return;
    out.push({ proposal: p, pairs: p.allocations.map((a) => ({ transactionId: p.transactionId, reservationId: a.reservationId, ledgerKey: a.ledgerKey, amountCents: a.amountCents })) });
  });
  return out;
}

/**
 * @param {object} deps
 * @param {() => object} deps.compute        a fresh pass over stored data
 * @param {(args: object) => object} deps.confirm  the controller's write path (`{ pairs, auto: true }`)
 * @returns {{ count: number, keys: string[] }} the receipts confirmed alone, `reservationId|ledgerKey`
 */
function runAutoConfirm({ compute, confirm }) {
  const keys = [];
  eligible(compute()).forEach(({ proposal }) => {
    // The previous confirmation changed the fiches: a proposal is re-checked on fresh data before it is written.
    const still = eligible(compute()).find((e) => e.proposal.id === proposal.id);
    if (!still) return;
    const answer = confirm({ pairs: still.pairs, auto: true });
    if (answer.status < 400) keys.push(...still.pairs.map((pair) => `${pair.reservationId}|${pair.ledgerKey}`));
  });
  return { count: keys.length, keys };
}

module.exports = { eligible, runAutoConfirm };
