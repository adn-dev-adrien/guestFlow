import { localIsoDate } from './localDate';

/**
 * The settlement a SAS's buttons chose, as the one tender of the whole amount to collect (« CB » = card on the books, « Chèque » = a cheque with its planned bank date,
 * specs/payments/cheque-planned-bank-date.md rule 6, « Payé en liquide » = the internal till) — the shape `useMoneyCommit` and `paymentBody` read. The amount is the
 * server's figure, handed in.
 */
export const reportOf = (settle, dueCents, plannedBankDate, chequeNumber = '') => ({
  tenders: [{
    method: settle, amountCents: dueCents, internal: settle === 'cash', ...(settle === 'cheque' ? { plannedBankDate, ...(chequeNumber ? { chequeNumber } : {}) } : {}),
  }],
  paidAt: localIsoDate(), canSubmit: settle !== 'cheque' || Boolean(plannedBankDate), gapCents: 0, receivedCents: dueCents, dueCents, draft: null, live: () => true,
});
