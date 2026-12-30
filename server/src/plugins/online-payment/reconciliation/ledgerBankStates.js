/**
 * specs/payments/payment-row-status.md rules 6-11 — what the reconciliation tells each paid row of a stay's ledger: one state per row
 * (`ledgerKey` of the ledger), the LEAST advanced of every receipt that paid it (gap, then awaited, then done).
 */
const { bankStateOf } = require('./receiptStates');
const { settlementLedgerRow } = require('./mollieCardSources');
const { baseKeyOf } = require('./expectedReceipts');

const RANK = { gap: 0, awaited: 1, done: 2 };

/** The ledger row a receipt of a stay paid, or null: a Mollie tranche rests on its base row (the reserve is only displayed), a settlement receipt on the row its split payment filed under. */
function rowOfItem(item, settlements, installments) {
  if (item.mollie) return item.ledgerKey.endsWith('#immediat') ? item.mollie.ledgerRow : null;
  const settlement = /^settlement-(\d+)/.exec(item.ledgerKey);
  if (!settlement) return baseKeyOf(item.ledgerKey);
  const found = settlements.find((s) => String(s.id) === settlement[1]);
  if (!found) return null;
  return found.targetKind === 'arrivalGroup' ? 'group' : settlementLedgerRow(found, installments);
}

/** `{ [ledgerKey]: state }` of the paid receipts of a reservation; the same row asked by several receipts keeps its least advanced state. */
function bankRowsOf(items, settlements, installments) {
  const rows = {};
  items.filter((i) => i.paid).forEach((i) => {
    const key = rowOfItem(i, settlements, installments);
    if (!key) return;
    const next = bankStateOf(i);
    if (!rows[key] || RANK[next.state] < RANK[rows[key].state]) rows[key] = next;
  });
  return rows;
}

/**
 * One computation serves the two readers of a stay's fiche (the ledger's states, the card's block): kept for the current tick only, and only while
 * what the pass reads of this reservation has not moved (`stamp`).
 */
function createFicheMemo(compute, stampOf) {
  let memo = null;
  return (reservationId) => {
    const stamp = stampOf(reservationId);
    if (memo && memo.id === reservationId && memo.stamp === stamp) return memo.data;
    memo = { id: reservationId, stamp, data: compute() };
    setImmediate(() => { memo = null; });
    return memo.data;
  };
}

module.exports = { bankRowsOf, createFicheMemo, rowOfItem };
