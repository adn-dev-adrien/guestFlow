/**
 * Option client-visibility helper (specs/linen/laundry-bath-mat.md §3 rule 11).
 *
 * A single source of truth for "should this option appear on a client/operator-facing
 * per-reservation surface?" — the reservation fiche, client emails, the devis PDF, the public
 * catalog/quote, the planning/dashboard chips. An option with `displayToClient = 0` is
 * internal-only (it still drives the laundry cards + stock projection). Default = visible, so any
 * option without the column / flag (legacy rows, minimal schemas) keeps the prior behaviour.
 */

function isClientVisibleOption(option) {
  if (!option) return false;
  // Absent column / undefined → visible (back-compat). Only an explicit 0 hides it.
  return Number(option.displayToClient == null ? 1 : option.displayToClient) !== 0;
}

/**
 * Composed-stay-guest-lifecycle rule 9 — the privatization fee is the price of the stay, never an article an e-mail lists
 * (« Option(s) réservée(s) »): it stays in the amounts and the devis PDF.
 */
function isListedInEmail(option) {
  return isClientVisibleOption(option) && String(option.autoOptionType || '') !== 'privatization_fee';
}

module.exports = { isClientVisibleOption, isListedInEmail };
