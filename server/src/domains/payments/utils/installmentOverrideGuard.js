/**
 * A hand-set arrival complement (`complementAmountOverride`) wins over the engine's auto-gap, so it can never carry the rest of a
 * closed installment plan: the plan card would announce a rest nobody asks (specs/payments/direct-installments.md rule 62).
 * Two gestures would create that state and are refused with 409 `COMPLEMENT_OVERRIDDEN`:
 *   - a typed installment that closes the plan with a shortfall while the complement is overridden;
 *   - a new override (a changed value) on a plan already closed with a rest.
 * An override sent back unchanged, or cleared, is always accepted.
 */
const { readInstallmentSummary } = require('./installmentSummary');
const { planShortfall } = require('./installmentPlan');
const installmentOverrideGuardModel = require('../models/installmentOverrideGuardModel');
const installmentOverrideGuardWritesModel = require('../../reservations/models/installmentOverrideGuardWritesModel');

const COMPLEMENT_OVERRIDDEN = 'Complément d’arrivée fixé à la main : le reste de l’échéancier ne peut pas s’y ajouter.';

const isSet = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

const refusal = () => ({ status: 409, error: 'COMPLEMENT_OVERRIDDEN', message: COMPLEMENT_OVERRIDDEN });

/** Typing an installment: `shortfallCents` is what the plan will hold below its target once the typed amount is stored. */
function typedAmountRefusal(row, { closes, shortfallCents }) {
  return closes && shortfallCents > 0 && isSet(row.complementAmountOverride) ? refusal() : null;
}

/**
 * A save that sends `sent` as the override (undefined = not sent: the stored one stays) and moves the plan's target to `targetCents`
 * (what the save will store; omitted = unchanged). Refused when the complement would then be hand-set beside a closed plan's rest — a
 * new value, or a price rise that creates or grows the rest under the override that stands. Everything else passes, a legacy stay
 * already holding both included: the operator is never trapped by a state he did not just create.
 */
function newOverrideRefusal(db, row, sent, { targetCents } = {}) {
  if (!(Number(row.installmentsTarget || 0) > 0)) return null;
  const stored = isSet(row.complementAmountOverride);
  const cleared = sent !== undefined && !isSet(sent);
  if (cleared || (!stored && !isSet(sent))) return null;
  const changed = sent !== undefined && isSet(sent)
    && !(stored && Math.round(Number(row.complementAmountOverride) * 100) === Math.round(Number(sent) * 100));
  const summary = readInstallmentSummary(db, row.id);
  if (!summary || !summary.closed) return null;
  const before = planShortfall(row, Infinity);
  const after = targetCents === undefined ? before : planShortfall({ ...row, installmentsTarget: targetCents / 100 }, Infinity);
  if (after <= 0) return null;
  return changed || after > before ? refusal() : null;
}

/**
 * Money received (a link paid at another amount) cannot be refused: when it leaves a closed plan with a rest beside a hand-set complement,
 * the override is cleared — the rest wins, the complement then follows the engine (loop r1 C6).
 */
function clearOverrideBesideRest(db, reservationId) {
  const row = installmentOverrideGuardModel.findReservationsById(db, Number(reservationId));
  if (!row || !isSet(row.complementAmountOverride) || !(Number(row.installmentsTarget || 0) > 0)) return false;
  if (planShortfall(row, Infinity) <= 0 || Number(row.installmentsClosed || 0) !== 1) return false;
  installmentOverrideGuardWritesModel.updateReservationsComplementAmountOverride(db, Number(reservationId));
  return true;
}

module.exports = { typedAmountRefusal, newOverrideRefusal, clearOverrideBesideRest, COMPLEMENT_OVERRIDDEN };
