/**
 * A hand-set arrival complement (`complementAmountOverride`) wins over the engine's auto-gap, so it can never carry the rest of a
 * closed installment plan: the plan card would announce a rest nobody asks (specs/payments/direct-installments.md rule 62).
 * Two gestures would create that state and are refused with 409 `COMPLEMENT_OVERRIDDEN`:
 *   - a typed installment that closes the plan with a shortfall while the complement is overridden;
 *   - a new override (a changed value) on a plan already closed with a rest.
 * An override sent back unchanged, or cleared, is always accepted.
 */
const { readInstallmentSummary } = require('./installmentSummary');
const { restOfPlan } = require('./installmentPlan');

const COMPLEMENT_OVERRIDDEN = 'Complément d’arrivée fixé à la main : le reste de l’échéancier ne peut pas s’y ajouter.';

const isSet = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

const refusal = () => ({ status: 409, error: 'COMPLEMENT_OVERRIDDEN', message: COMPLEMENT_OVERRIDDEN });

/** Typing an installment: `shortfallCents` is what the plan will hold below its target once the typed amount is stored. */
function typedAmountRefusal(row, { closes, shortfallCents }) {
  return closes && shortfallCents > 0 && isSet(row.complementAmountOverride) ? refusal() : null;
}

/** The fiche saving a complement amount: `sent` is the posted override (undefined = not sent). */
function newOverrideRefusal(db, row, sent) {
  if (sent === undefined || !isSet(sent)) return null;
  if (isSet(row.complementAmountOverride) && Math.round(Number(row.complementAmountOverride) * 100) === Math.round(Number(sent) * 100)) return null;
  if (!(Number(row.installmentsTarget || 0) > 0)) return null;
  const summary = readInstallmentSummary(db, row.id);
  return summary && summary.closed && restOfPlan(row, Infinity) > 0 ? refusal() : null;
}

module.exports = { typedAmountRefusal, newOverrideRefusal, COMPLEMENT_OVERRIDDEN };
