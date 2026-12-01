import { localIsoDate } from './localDate';

/**
 * The settlement a SAS's buttons chose, as the one tender of the whole amount to collect (« CB / Chèque » = card on the books, « Payé en liquide » = the internal till) — the
 * shape `useMoneyCommit` and `paymentBody` read. The amount is the server's figure, handed in.
 */
export const reportOf = (settle, dueCents) => ({
  tenders: [{ method: settle === 'cash' ? 'cash' : 'card', amountCents: dueCents, internal: settle === 'cash' }],
  paidAt: localIsoDate(), canSubmit: true, gapCents: 0, receivedCents: dueCents, dueCents, draft: null, live: () => true,
});
