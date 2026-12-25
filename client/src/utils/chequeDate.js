// specs/payments/cheque-planned-bank-date.md §3.1 — the planned bank date a screen holds for a cheque. `planned` is what the operator typed
// (null or undefined while untouched): untouched, it follows the day the cheque is received. No rule here: the server validates the date.
import { parisIsoToday } from './isoDay';

export const chequeDateOf = (planned, receivedDate) => planned ?? receivedDate ?? parisIsoToday();

/** The one tender of a payment made by one cheque (rule 6). */
export const chequeTender = (amountCents, planned, receivedDate, number = '') => ({
  method: 'cheque', amountCents, plannedBankDate: chequeDateOf(planned, receivedDate), ...(number ? { chequeNumber: number } : {}),
});

/** Whether a refusal of the server is about the planned date (§4.3): it is then shown on the field. */
export const isChequeDateRefusal = (refusal) => Boolean(refusal) && refusal.field === 'plannedBankDate';

/** Whether a refusal of the server is about the cheque number (specs/reservations/reservation-fiche-declutter.md rule 15): shown on its field. */
export const isChequeNumberRefusal = (refusal) => Boolean(refusal) && refusal.field === 'chequeNumber';
