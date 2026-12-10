/**
 * The receipts export of the month, contract v1 (specs/accounting/accounting-receipts-connector.md rules 13-28).
 * Pure: what the reader found in, the exact body of `contrat-v1.json` out. No key is added and none removed.
 */

const { day, parisIso, parisMonthBounds } = require('./dates');
const { breakdownOf } = require('./receiptsBreakdown');

const instant = (value) => Date.parse(String(value)) || 0;

/** Rule 18 — the drafts of one credit, the ones of a same receipt (or tranches of it) merged into one allocation. */
function allocationsOf(drafts) {
  const merged = new Map();
  drafts.forEach((draft) => {
    const found = merged.get(draft.mergeKey);
    if (found) found.amountCents += draft.amountCents;
    else merged.set(draft.mergeKey, { ...draft });
  });
  return [...merged.values()].map((draft) => ({
    client: draft.client,
    object: draft.object,
    kind: draft.kind,
    ledgerKey: draft.ledgerKey,
    reservationId: draft.reservationId,
    amountCents: draft.amountCents,
    paymentId: draft.paymentId,
    invoice: draft.invoice,
    saleDate: draft.saleDate,
    // Rules 20-21 — published only when exact to the cent.
    breakdown: draft.journal
      ? breakdownOf({ lines: draft.journal.lines, amountCents: draft.amountCents, commissionLabel: draft.commissionLabel, standalone: draft.standalone })
      : [],
  }));
}

function creditOf(credit) {
  const base = {
    transactionId: credit.transactionId,
    settledAt: parisIso(credit.settledAt),
    amountCents: credit.amountCents,
    label: credit.label,
    reference: credit.reference,
    operationType: credit.operationType,
  };
  if (credit.outside) return { ...base, state: 'outside', allocations: [] };
  const allocations = allocationsOf(credit.drafts);
  const allocated = allocations.reduce((sum, a) => sum + a.amountCents, 0);
  let state = 'unmatched';
  if (allocated >= credit.amountCents) state = 'reconciled';
  else if (allocated > 0) state = 'partial';
  return { ...base, state, allocations };
}

/** Rules 22-24 — what the sales of the month still wait for: credited after the month, or not at all yet. */
function paidLaterOf(facts, lastDay) {
  const items = [];
  facts.forEach((fact) => {
    const later = fact.credits.filter((c) => c.settledAt && day(c.settledAt) > lastDay);
    const amountCents = later.reduce((sum, c) => sum + c.amountCents, 0) + fact.openCents;
    if (!(amountCents > 0)) return;
    const latest = [...later].sort((a, b) => instant(a.settledAt) - instant(b.settledAt) || String(a.transactionId).localeCompare(String(b.transactionId))).pop() || null;
    items.push({
      date: fact.date || '',
      item: {
        client: fact.client,
        object: fact.object,
        kind: fact.kind,
        invoice: fact.invoice,
        amountCents,
        settledAt: latest ? parisIso(latest.settledAt) : null,
        transactionId: latest ? latest.transactionId : null,
        label: latest ? latest.label : null,
      },
    });
  });
  return items
    .sort((a, b) => a.date.localeCompare(b.date) || a.item.client.localeCompare(b.item.client))
    .map(({ item }) => item);
}

/**
 * @param {{ month: string, bankReadAt: string|null, credits: object[], paidLater: object[] }} facts  the reader's
 * @param {Date} now
 */
function buildReceiptsExport(facts, now = new Date()) {
  const { lastDay } = parisMonthBounds(facts.month);
  const credits = facts.credits.map(creditOf);
  return {
    version: 1,
    month: facts.month,
    timezone: 'Europe/Paris',
    generatedAt: parisIso(now),
    bankReadAt: facts.bankReadAt ? parisIso(facts.bankReadAt) : null,
    credits,
    paidLater: paidLaterOf(facts.paidLater, lastDay),
    knownTransactionIds: credits.map((c) => c.transactionId),
  };
}

module.exports = { buildReceiptsExport, allocationsOf };
