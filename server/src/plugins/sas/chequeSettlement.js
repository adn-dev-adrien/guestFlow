/**
 * « Chèque » at the SAS and on the home's pending complement (specs/payments/cheque-planned-bank-date.md rules 1, 6-7, §4.3): `{ plannedBankDate }`
 * in place of the card / cash mode of a block, the amount the server's, stored as a settlement of one line.
 *
 *   chequeOf(value)                          → `{ plannedBankDate }` | null (the block was not paid by cheque)
 *   chequeRefusal(cheques)                   → the 400 body of the first bad planned date, or null; checked before anything is written
 *   recordSasCheque(id, before, cheque, buckets) → null, or the warning when the settlement could not be recorded on what was just paid
 *   recordOnParts(id, before, after, prepared, parts) → the settlement of the buckets a commit paid, on the arrival group or the bucket(s)
 */

const sdk = require('../sdk');

const reservationsModel = sdk.coreModule('reservationsModel');
const settlementService = sdk.coreModule('paymentSettlementService');
const { plannedBankDateError } = sdk.coreModule('paymentTenders');
const { parseGroup } = sdk.coreModule('arrivalPaymentGroup');

const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());

const chequeOf = (value) => (value && typeof value === 'object' ? { plannedBankDate: value.plannedBankDate } : null);

function chequeRefusal(cheques) {
  for (const cheque of cheques.filter(Boolean)) {
    const error = plannedBankDateError('cheque', cheque.plannedBankDate, todayIso());
    if (error) return { error: 'INVALID_TENDERS', message: error, field: 'plannedBankDate' };
  }
  return null;
}

function recordOnParts(reservationId, before, after, prepared, parts) {
  const group = parseGroup(after.arrivalPaymentGroup);
  const grouped = group && parts.every((p) => group.buckets.includes(p.kind)) && parts.length > 1;
  return settlementService.record({
    reservationId,
    targetKind: grouped ? 'arrivalGroup' : 'bucket',
    targetKey: grouped ? group.at : parts[0].kind,
    paidDate: grouped ? group.at : (after[`${parts[0].kind}PaidDate`] || before.departureSasDoneAt || after.endDate),
    prepared,
    parts,
  });
}

/** Re-running a commit whose buckets were already paid records nothing: their cheque is already there. */
function recordSasCheque(reservationId, before, cheque, names) {
  const after = reservationsModel.getRow(reservationId) || {};
  const parts = settlementService.flippedParts(before, after).filter((p) => names.includes(p.kind));
  const dueCents = parts.reduce((sum, p) => sum + p.amountCents, 0);
  if (!(dueCents > 0)) return null;
  const prepared = settlementService.prepare({
    tenders: [{ method: 'cheque', amountCents: dueCents, plannedBankDate: cheque.plannedBankDate }], dueCents, date: todayIso(),
  });
  const recorded = prepared.ok ? recordOnParts(reservationId, before, after, prepared, parts) : prepared;
  return recorded.ok ? null : { code: 'SPLIT_NOT_RECORDED', message: 'Paiement enregistré sans la date du chèque : la saisir depuis la fiche.' };
}

module.exports = { chequeOf, chequeRefusal, recordSasCheque, recordOnParts };
