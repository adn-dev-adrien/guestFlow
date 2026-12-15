/**
 * Keeps the stored installments in step with the stay (specs/payments/direct-installments.md rules 7-9a, 13).
 *
 * `syncAfterTotalChange` is what every recalculation of the reservation total ends with: the dates that
 * fell after the arrival are brought back (rule 13), the amounts are rebalanced (rules 7, 8, 9a) and the
 * new target stored. Every function takes the database handle it must work on, so the HTTP save, the
 * payment recorders and the tests share the same code.
 */

const { buildModel } = require('../models/installmentsModel');
const { rebalance } = require('../../pricing/utils/installmentPlan');
const { addDaysToIsoDate } = require('../../pricing/utils/devisHelpers');
const installmentSyncModel = require('../models/installmentSyncModel');
const stayInstallmentWritesModel = require('../../reservations/models/stayInstallmentWritesModel');

// Rule 13 — an unpaid installment dated after the (moved) arrival day is brought back to it; the ones
// before it give way one day each, so the strict order of rule 11 still holds.
function clampDates(model, rows, startDate) {
  const arrival = String(startDate).slice(0, 10);
  let ceiling = arrival;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (Number(rows[i].paid) === 1) continue;
    const due = rows[i].dueDate < ceiling ? rows[i].dueDate : ceiling;
    if (due !== rows[i].dueDate) model.updateRow(rows[i].id, { dueDate: due });
    ceiling = addDaysToIsoDate(due, -1);
  }
}

/**
 * @param {object} db
 * @param {number} reservationId
 * @param {{ targetCents: number, startDate: string }} change  the pre-arrival amount and the arrival day
 * @returns {{ gapCents: number, frozen: boolean, added: Map<number, number> } | null}  null without a plan
 */
function syncAfterTotalChange(db, reservationId, { targetCents, startDate }) {
  const model = buildModel(db);
  const rows = model.listFor(reservationId);
  if (rows.length === 0) return null;
  let result;
  db.transaction(() => {
    clampDates(model, rows, startDate);
    const current = model.listFor(reservationId);
    result = rebalance({ installments: current, targetCents });
    model.applyAmounts(reservationId, result.amounts, { clearPins: result.clearPins, unpin: result.unpin, added: result.added });
    model.setTarget(reservationId, targetCents);
  }).immediate();
  return { gapCents: result.gapCents, frozen: result.frozen, added: result.added };
}

/** Same rebalance on the target already stored — after an installment was paid for another amount. */
function rebalanceStored(db, reservationId) {
  const model = buildModel(db);
  const rows = model.listFor(reservationId);
  if (rows.length === 0) return null;
  const stay = installmentSyncModel.findReservationsInstallmentsTargetById(db, Number(reservationId));
  const result = rebalance({ installments: rows, targetCents: Math.round(Number(stay.installmentsTarget || 0) * 100) });
  model.applyAmounts(reservationId, result.amounts, { clearPins: result.clearPins, unpin: result.unpin, added: result.added });
  return result;
}

/**
 * Rule 54 — the stored arrival complement follows the plan's shortfall after a write that did not go through the fiche's
 * save: the engine's figure is stored unless the complement is collected or the operator set its amount. Never blocks the
 * write that called it: a stay the engine cannot quote keeps its stored complement.
 */
function restampComplementFromEngine(db, reservationId) {
  try {
    const row = installmentSyncModel.findStayRowById(db, Number(reservationId));
    if (!row) return;
    // Rule 33 of domain-privatization — the plugin that composes the stay is off: the engine would price it as a one-property stay, the stored figure stands.
    if (require('../../reservations/utils/staySeams').writeRefusal(db, reservationId)) return;
    if (Number(row.complementPaid || 0) === 1 || Number(row.complementPaidCash || 0) === 1) return;
    // Loop r1 C6 — money received leaves a closed plan with a rest: a hand-set complement cannot carry it, the rest wins.
    if (require('./installmentOverrideGuard').clearOverrideBesideRest(db, reservationId)) row.complementAmountOverride = null;
    if (row.complementAmountOverride != null && row.complementAmountOverride !== '') return;
    const quote = require('../../reservations/utils/storedReservationQuote').quoteStoredReservation(db, row);
    if (!quote || quote.error || typeof quote.complementAmount !== 'number') return;
    stayInstallmentWritesModel.updateReservationsComplementAmount(db, quote.complementAmount, Number(reservationId));
  } catch { /* the stored complement stays; the next save of the fiche restates it */ }
}

module.exports = { syncAfterTotalChange, rebalanceStored, restampComplementFromEngine };
