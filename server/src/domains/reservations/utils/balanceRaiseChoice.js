/**
 * specs/payments/complement-payment-request.md rules 7-8 — a save that raises a balance the guest was already asked for,
 * because lines were added, asks the operator where the extra goes: « Ajouter au complément » routes the added lines
 * to the arrival complement (« Forcer en complément »), « Ajouter au solde » saves as today.
 */
const { matchStoredCustomLines } = require('./storedCustomLines');
const { isPricedCustomLine } = require('../../pricing/utils/pricing/storedLines');

const CHOICES = Object.freeze(['complement', 'balance']);

const toCents = (euros) => Math.round(Number(euros || 0) * 100);

/** Marks every posted line that has no stored counterpart `inComplement: 1`; mutates the lines in place. */
function routeAddedLinesToComplement({ options, resources, customOptions }, routing) {
  const route = (line) => { line.inComplement = 1; };
  for (const o of options || []) if (o && !routing.options.has(Number(o.optionId))) route(o);
  for (const r of resources || []) if (r && !routing.resources.has(Number(r.resourceId))) route(r);
  const lines = customOptions || [];
  const matches = matchStoredCustomLines(lines, routing.customs);
  lines.forEach((line, i) => { if (line && !matches[i] && isPricedCustomLine(line)) route(line); });
}

/**
 * `{ balanceCents, addedCents }` when the save raises an unpaid balance that an open balance or full link already asks
 * for, on a stay with no instalment plan; null otherwise.
 */
function balanceRaiseQuestion({ stored, quote, links, plan }) {
  if (plan || !stored || Number(stored.balancePaid || 0) === 1) return null;
  const requested = (links || []).some((l) => ['balance', 'full'].includes(String(l.type)) && l.status === 'open' && !l.basketJson);
  if (!requested) return null;
  const balanceCents = toCents(stored.balanceAmount);
  const addedCents = toCents(quote.balanceAmount) - balanceCents;
  return addedCents > 0 ? { balanceCents, addedCents } : null;
}

module.exports = { CHOICES, routeAddedLinesToComplement, balanceRaiseQuestion };
