/**
 * What each payment paid, line by line — the figures behind the coloured lines and the payment chips of a fiche's « Résumé tarifaire »
 * (specs/payments/fiche-payment-coverage.md rules 4-6, 9, 12-13). Pure: no DB, no clock; the caller hands over the document's lines and
 * the allocation rows it already read, and nothing is written.
 *
 *   coverageOf({ lines, allocations, extra, wholeScope, scopes }) → { byLine: Map<ref, coverage>, payments }
 *     `lines`        [{ id, ref, totalCents, offered, inComplement?, collectAt?, status?, settledCents? }] — the document's lines. `status` (`offered` | `cancelled` | `paid` | `due`) and
 *                    `settledCents` are the settlement's when the document carries them; otherwise the state is read off the allocations of the line
 *     `allocations`  [{ lineRef, amountCents, paymentKey, label, paidAt }] — one row per payment that filed money on a line (`standaloneSale.paidByOf`, a stay's
 *                    `payment_allocations`). A negative row (a refund) is never a payment and never tints a line (rule 12); a negative row of a payment (the fallen tax) lowers that payment's amount (rule 15b). A row with no `lineRef`, or one
 *                    no line carries, is money on the document as a whole: its payment is listed with no line; a row with no `lineRef` also pays, for the
 *                    display only, the lines not covered by their own rows, in line order (rule 13)
 *                    `outsideStay: true` marks money that is not stay money (a mid-stay note's): it is listed as a payment but never pays a line
 *                    `pool` (`pre` | `complement` | `endOfStay`) names the moment a row with no line settled: `pre` pays the lines collected before the arrival (`inComplement` 0 and not `collectAt` `departure`, the accommodation being one), `complement` the lines forced to the arrival complement, `endOfStay` the lines collected at departure (`collectAt` `departure`) then the complement's
 *     `unfiledFirstCents` the part of the money on no line that is not a line's (the tourist tax a settlement carries): it never pays a line; a number, or `{ pre, complement, endOfStay }` per pool
 *     `surplusCents` money the document holds beyond what it declares (the tourist tax collected above the tax now due): it pays the lines still open, after every moment paid its own (rule 15b)
 *     `extra`        rows of the same shape for money the document does not hold (a payment taken on the booking before the sale document existed)
 *     `wholeScope`   opt-in: the qualifier (`scope`) of a payment that paid no line, « Séjour entier » on a stay; without it no payment carries a `scope`
 *     `scopes`       Map<ref, text> — a ref that is no line but has its own name (the tourist tax): a payment filed only on such refs says that text instead of `wholeScope`
 *   `coverage`  { lineId, state: 'paid' | 'partial' | 'none' | 'offered', settledCents, totalCents, payments: [{ paymentKey, label, paidAt, amountCents }] }
 *               `lineId` is the line's id, or its ref while it has none
 *   `payments`  [{ paymentKey, label, paidAt, amountCents, lineIds, scope? }] — every payment, oldest first (a payment with no date last), the lines it paid in `lineIds`
 */

const isCents = (value) => Number.isInteger(value);
// The moment a line is collected: `departure` (sold or moved to the end of stay, `collectAt`), else `complement` (forced to the arrival complement), else `pre`.
const momentOf = (line) => (line.collectAt === 'departure' ? 'departure' : Number(line.inComplement || 0) === 1 ? 'complement' : 'pre');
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
  lines = [], allocations = [], extra = [], unfiledFirstCents = 0, wholeScope = null, scopes = new Map(), surplusCents = 0,
} = {}) {
  const rows = [...allocations, ...extra];
  const payments = rows.filter((row) => row && row.paymentKey && isCents(row.amountCents) && row.amountCents > 0);
  // Rule 15b — a negative share of a payment (the tourist tax that fell after the solde, netted by the next entry) lowers the payment's amount and pays nothing: the chips add up every row of a payment with its sign.
  const signed = rows.filter((row) => row && row.paymentKey && isCents(row.amountCents) && row.amountCents !== 0);
  const refs = new Set(lines.map((line) => line.ref));
  const keyOf = (line) => (line.id == null ? line.ref : line.id);

  const byLine = new Map();
  const live = lines.filter((line) => line.status !== 'cancelled');
  // A refund never tints a line (rule 12): what a line has settled is what was filed on it, refunds apart.
  const own = new Map();
  const surplus = { pre: 0, complement: 0, endOfStay: 0 };
  for (const line of live) {
    // A line collected at departure owes nothing before the stay: what a pre-arrival payment was filed on it (the allocations spread it over every line not forced to the complement)
    // is money of the pre-arrival lines, not this line's.
    const strayed = line.status || isCents(line.settledCents) || momentOf(line) !== 'departure' ? [] : payments.filter((row) => row.lineRef === line.ref && row.pool === 'pre');
    surplus.pre += strayed.reduce((sum, row) => sum + row.amountCents, 0);
    const filed = payments.filter((row) => row.lineRef === line.ref && !strayed.includes(row)).reduce((sum, row) => sum + row.amountCents, 0);
    own.set(line.ref, Math.max(0, isCents(line.settledCents) ? line.settledCents : filed));
  }
  // What the allocations filed on a line beyond what is due on it (a stay discount's share does not follow the contributions an acompte was filed by) is no more
  // that line's than money on no line: it pays the lines of its moment that still have room, so « Reste à payer » 0 never leaves a line partly paid.
  for (const line of live) {
    if (line.offered || line.status || isCents(line.settledCents)) continue;
    const over = own.get(line.ref) - Math.max(0, Number(line.totalCents) || 0);
    if (over > 0) {
      own.set(line.ref, own.get(line.ref) - over);
      surplus[momentOf(line) === 'departure' ? 'endOfStay' : momentOf(line)] += over;
    }
  }
  // Money filed on no line (a settlement, an installment) pays the lines its rows do not cover, in line order, each whole before
  // the next, as `allocateDocumentPayment` files a payment (rule 13): display only, nothing is written. A line that brings its
  // own settlement (`status` / `settledCents`) is the document's reading and is not touched. Each row carries the moment it settled (`pool`):
  // `pre` (acompte, solde, instalment) pays the lines collected before the arrival, `complement` (arrival, end of stay) the lines forced to the
  // complement; a row with no `pool` pays any line. `unfiledFirstCents` is the share of that money that is no line's (the tourist tax a
  // settlement carries), a number (taken off the untagged pool) or `{ pre, complement, endOfStay }`: taken off its pool first.
  const taxOf = (pool) => (typeof unfiledFirstCents === 'object' && unfiledFirstCents ? Number(unfiledFirstCents[pool]) || 0 : (pool === 'any' ? Number(unfiledFirstCents) || 0 : 0));
  const eligible = (pool, line) => pool === 'any' || (pool === 'endOfStay' ? momentOf(line) !== 'pre' : momentOf(line) === pool);
  // What a moment's money pays beyond its own lines (a stay discount's share moved between families when a line was sold, a rounding) pays the lines still open, whichever
  // their moment, once every moment has paid its own: « Reste à payer » 0 never leaves a line partly paid.
  let spare = Math.max(0, Number(surplusCents) || 0);
  for (const pool of ['pre', 'complement', 'endOfStay', 'any']) {
    const order = pool === 'endOfStay' ? [...live.filter((line) => momentOf(line) === 'departure'), ...live.filter((line) => momentOf(line) !== 'departure')] : live;
    let unfiled = Math.max(0, payments
      .filter((row) => row.lineRef == null && !row.outsideStay && (row.pool || 'any') === pool)
      .reduce((sum, row) => sum + row.amountCents, 0) - taxOf(pool) + (surplus[pool] || 0));
    for (const line of order) {
      if (unfiled <= 0) break;
      if (line.offered || line.status || isCents(line.settledCents) || !eligible(pool, line)) continue;
      const room = Math.max(0, (Number(line.totalCents) || 0) - own.get(line.ref));
      const take = Math.min(room, unfiled);
      own.set(line.ref, own.get(line.ref) + take);
      unfiled -= take;
    }
    spare += unfiled;
  }
  for (const line of live) {
    if (spare <= 0) break;
    if (line.offered || line.status || isCents(line.settledCents)) continue;
    const take = Math.min(Math.max(0, (Number(line.totalCents) || 0) - own.get(line.ref)), spare);
    own.set(line.ref, own.get(line.ref) + take);
    spare -= take;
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
  const whole = foldPayments(signed).filter((payment) => payment.amountCents > 0);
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
