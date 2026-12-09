/**
 * What each payment paid, line by line — the figures behind the coloured lines and the payment chips of a fiche's « Résumé tarifaire »
 * (specs/payments/fiche-payment-coverage.md rules 4-6, 9, 12-13). Pure: no DB, no clock; the caller hands over the document's lines and
 * the allocation rows it already read, and nothing is written.
 *
 *   coverageOf({ lines, allocations, extra, wholeScope, scopes }) → { byLine: Map<ref, coverage>, payments }
 *     `lines`        [{ id, ref, totalCents, offered, status?, settledCents? }] — the document's lines. `status` (`offered` | `cancelled` | `paid` | `due`) and
 *                    `settledCents` are the settlement's when the document carries them; otherwise the state is read off the allocations of the line
 *     `allocations`  [{ lineRef, amountCents, paymentKey, label, paidAt }] — one row per payment that filed money on a line (`standaloneSale.paidByOf`, a stay's
 *                    `payment_allocations`). A negative row (a refund) is never a payment and never tints a line (rule 12). A row with no `lineRef`, or one
 *                    no line carries, is money on the document as a whole: its payment is listed with no line; a row with no `lineRef` also pays, for the
 *                    display only, the lines not covered by their own rows, in line order (rule 13)
 *                    `outsideStay: true` marks money that is not stay money (a mid-stay note's): it is listed as a payment but never pays a line
 *     `unfiledFirstCents` the part of the money on no line that is not a line's (the tourist tax a settlement carries): it never pays a line
 *     `extra`        rows of the same shape for money the document does not hold (a payment taken on the booking before the sale document existed)
 *     `wholeScope`   opt-in: the qualifier (`scope`) of a payment that paid no line, « Séjour entier » on a stay; without it no payment carries a `scope`
 *     `scopes`       Map<ref, text> — a ref that is no line but has its own name (the tourist tax): a payment filed only on such refs says that text instead of `wholeScope`
 *   `coverage`  { lineId, state: 'paid' | 'partial' | 'none' | 'offered', settledCents, totalCents, payments: [{ paymentKey, label, paidAt, amountCents }] }
 *               `lineId` is the line's id, or its ref while it has none
 *   `payments`  [{ paymentKey, label, paidAt, amountCents, lineIds, scope? }] — every payment, oldest first (a payment with no date last), the lines it paid in `lineIds`
 */

const isCents = (value) => Number.isInteger(value);
const label = (labels) => [...new Set(labels.filter(Boolean))].join(' + ') || 'Paiement';

const byDate = (a, b) => {
  if (a.paidAt === b.paidAt) return a.order - b.order;
  if (!a.paidAt) return 1;
  if (!b.paidAt) return -1;
  return a.paidAt < b.paidAt ? -1 : 1;
};

/** Folds the rows of one payment (`paymentKey`) into `{ paymentKey, label, paidAt, amountCents, order }`. */
function foldPayments(rows) {
  const byKey = new Map();
  rows.forEach((row, order) => {
    const held = byKey.get(row.paymentKey) || {
      paymentKey: row.paymentKey, labels: [], paidAt: null, amountCents: 0, order,
    };
    held.labels.push(row.label);
    held.amountCents += row.amountCents;
    if (row.paidAt && (!held.paidAt || row.paidAt < held.paidAt)) held.paidAt = row.paidAt;
    byKey.set(row.paymentKey, held);
  });
  return [...byKey.values()].sort(byDate)
    .map(({ labels, order, ...rest }) => ({ ...rest, label: label(labels) }));
}

function stateOf({ status, settledCents, totalCents, offered }) {
  if (offered || status === 'offered') return 'offered';
  if (settledCents <= 0) return 'none';
  if (status === 'paid') return 'paid';
  if (status === 'due') return 'partial';
  if (totalCents <= 0) return 'none';
  return settledCents >= totalCents ? 'paid' : 'partial';
}

function coverageOf({
  lines = [], allocations = [], extra = [], unfiledFirstCents = 0, wholeScope = null, scopes = new Map(),
} = {}) {
  const rows = [...allocations, ...extra];
  const payments = rows.filter((row) => row && row.paymentKey && isCents(row.amountCents) && row.amountCents > 0);
  const refs = new Set(lines.map((line) => line.ref));
  const keyOf = (line) => (line.id == null ? line.ref : line.id);

  const byLine = new Map();
  const live = lines.filter((line) => line.status !== 'cancelled');
  // A refund never tints a line (rule 12): what a line has settled is what was filed on it, refunds apart.
  const own = new Map();
  for (const line of live) {
    const filed = payments.filter((row) => row.lineRef === line.ref).reduce((sum, row) => sum + row.amountCents, 0);
    own.set(line.ref, Math.max(0, isCents(line.settledCents) ? line.settledCents : filed));
  }
  // Money filed on no line (a settlement, an installment) pays the lines its rows do not cover, in line order, each whole before
  // the next, as `allocateDocumentPayment` files a payment (rule 13): display only, nothing is written. A line that brings its
  // own settlement (`status` / `settledCents`) is the document's reading and is not touched.
  // `unfiledFirstCents` is the share of that money that is no line's (the tourist tax a settlement carries): taken off the pool first.
  let unfiled = Math.max(0, payments.filter((row) => row.lineRef == null && !row.outsideStay).reduce((sum, row) => sum + row.amountCents, 0) - (Number(unfiledFirstCents) || 0));
  for (const line of live) {
    if (unfiled <= 0) break;
    if (line.offered || line.status || isCents(line.settledCents)) continue;
    const room = Math.max(0, (Number(line.totalCents) || 0) - own.get(line.ref));
    const take = Math.min(room, unfiled);
    own.set(line.ref, own.get(line.ref) + take);
    unfiled -= take;
  }
  for (const line of live) {
    const mine = payments.filter((row) => row.lineRef === line.ref);
    const settledCents = own.get(line.ref);
    const totalCents = Number(line.totalCents) || 0;
    byLine.set(line.ref, {
      lineId: keyOf(line),
      state: stateOf({
        status: line.status, settledCents, totalCents, offered: Boolean(line.offered),
      }),
      settledCents,
      totalCents,
      payments: foldPayments(mine),
    });
  }

  const scopeOf = (key) => {
    const uncovered = payments.filter((row) => row.paymentKey === key && (!row.lineRef || !refs.has(row.lineRef)));
    const named = new Set(uncovered.map((row) => scopes.get(row.lineRef)));
    return named.size === 1 && !named.has(undefined) ? [...named][0] : wholeScope;
  };
  const whole = foldPayments(payments);
  return {
    byLine,
    payments: whole.map((payment) => {
      const lineIds = live
        .filter((line) => payments.some((row) => row.paymentKey === payment.paymentKey && row.lineRef === line.ref))
        .map(keyOf);
      const scope = lineIds.length ? null : scopeOf(payment.paymentKey);
      return { ...payment, lineIds, ...(scope ? { scope } : {}) };
    }).filter((payment) => payment.lineIds.length > 0
      || payments.some((row) => row.paymentKey === payment.paymentKey && (!row.lineRef || !refs.has(row.lineRef)))),
  };
}

module.exports = { coverageOf };
