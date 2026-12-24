// specs/payments/cheque-planned-bank-date.md §3.1 — the planned bank date a screen holds for a cheque. `planned` is what the operator typed
// (null or undefined while untouched): untouched, it follows the day the cheque is received. No rule here: the server validates the date.
import { localIsoToday } from './isoDay';

export const chequeDateOf = (planned, receivedDate) => planned ?? receivedDate ?? localIsoToday();

/** The one tender of a payment made by one cheque (rule 6). */
export const chequeTender = (amountCents, planned, receivedDate) => ({
  method: 'cheque', amountCents, plannedBankDate: chequeDateOf(planned, receivedDate),
});

/** Whether a refusal of the server is about the planned date (§4.3): it is then shown on the field. */
export const isChequeDateRefusal = (refusal) => Boolean(refusal) && refusal.field === 'plannedBankDate';
