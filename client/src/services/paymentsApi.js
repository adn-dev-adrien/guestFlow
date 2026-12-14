import { request, API } from './http';

export const paymentsApi = {
  // Rapprochement bancaire Qonto (specs/accounting/qonto-bank-reconciliation.md §4.3) + the generic plugin settings
  getReconciliation: (view, filter) => request(`/payments/reconciliation?view=${encodeURIComponent(view || 'todo')}${filter ? `&filter=${encodeURIComponent(filter)}` : ''}`),
  getMollieReserveAttention: () => request('/payments/reconciliation/reserve-attention'),
  readReconciliation: (view, filter) => request(`/payments/reconciliation/read?view=${encodeURIComponent(view || 'todo')}${filter ? `&filter=${encodeURIComponent(filter)}` : ''}`, { method: 'POST' }),
  confirmReconciliation: (payload) => request('/payments/reconciliation/links', { method: 'POST', body: payload }),
  undoReconciliation: (transactionId) => request(`/payments/reconciliation/links/${encodeURIComponent(transactionId)}`, { method: 'DELETE' }),
  discardReconciliation: (payload) => request('/payments/reconciliation/discards', { method: 'POST', body: payload }),
  setReconciliationOutside: (transactionId, outside) => request(`/payments/reconciliation/transactions/${encodeURIComponent(transactionId)}/outside`, { method: outside ? 'POST' : 'DELETE' }),
  getReconciliationCandidates: ({ transactionId, q, offset, othersOffset } = {}) => request(`/payments/reconciliation/candidates?transactionId=${encodeURIComponent(transactionId || '')}&q=${encodeURIComponent(q || '')}&offset=${Number(offset) || 0}&othersOffset=${Number(othersOffset) || 0}`),
  getReconciliationFicheCredits: (reservationId, { q, offset } = {}) => request(`/payments/reconciliation/reservations/${encodeURIComponent(reservationId)}/credits?q=${encodeURIComponent(q || '')}&offset=${Number(offset) || 0}`),
  previewReconciliationAllocation: (payload) => request('/payments/reconciliation/allocation-preview', { method: 'POST', body: payload }),
  linkReconciliationBatch: (payload) => request('/payments/reconciliation/links/batch', { method: 'POST', body: payload }),
  confirmAllReconciliation: (payload) => request('/payments/reconciliation/confirm-all', { method: 'POST', body: payload }),
  // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 15 — « Tester » on the optional Mollie account (the typed token, else the stored one).
  // specs/accounting/mollie-settlement-receipts.md §4.3 — the card's counters, and « Réessayer » on one credit.
  getMollieStatementsStatus: () => request('/payments/reconciliation/mollie-statements/status'),
  mollieStatementUrl: (transactionId) => `${API}/payments/reconciliation/mollie-statements/${encodeURIComponent(transactionId)}.pdf`,
  retryMollieStatement: (transactionId) => request(`/payments/reconciliation/mollie-statements/${encodeURIComponent(transactionId)}/retry`, { method: 'POST', body: {} }),
  getReconciliationBankAccounts: () => request('/payments/reconciliation/bank-accounts'),
  // « Vente hors séjour » (specs/pricing/pricing-components.md rules 53, 74): the counter's quote, sale, day list and link.
  getStandaloneSales: (day) => request(`/standalone-sales${day ? `?day=${day}` : ''}`),
  getStandaloneVatRates: () => request('/standalone-sales/vat-rates'),
  getOutsideSellability: (params) => request(`/standalone-sales/sellability?${new URLSearchParams(params)}`),
  quoteStandaloneSale: (body, { signal } = {}) => request('/standalone-sales/quote', {
    method: 'POST', body, signal, readOnly: true,
  }),
  sellStandaloneSale: (body) => request('/standalone-sales', { method: 'POST', body }),
  mintStandaloneSaleLink: (id, body = {}) => request(`/standalone-sales/${id}/payment-link`, { method: 'POST', body }),
  withdrawStandaloneSaleLink: (id, linkId) => request(`/standalone-sales/${id}/payment-link/${linkId}`, { method: 'DELETE' }),
  emailStandaloneSaleLink: (id, linkId) => request(`/standalone-sales/${id}/payment-link/${linkId}/email`, { method: 'POST' }),
  closeStandaloneSaleObligation: (id, obligationId, status = 'settled') => request(`/standalone-sales/${id}/obligations/${obligationId}`, { method: 'PATCH', body: { status } }),
  // Online payments (specs/payments/online-payments-qonto.md). Qonto connection state + configurable timings.
  getPaymentSettings: () => request('/payments/settings'),
  getQontoStatus: () => request('/payments/qonto/status'),
  // The Qonto application settings + the connection test (specs/settings/qonto-settings-in-app.md §4.3).
  // Secrets travel one way only: written here, never read back.
  updateQontoCredentials: (payload) => request('/payments/qonto/credentials', { method: 'PUT', body: payload }),
  testQontoConnection: () => request('/payments/qonto/test', { method: 'POST' }),
  getQontoBankAccounts: () => request('/payments/qonto/bank-accounts'),
  connectQontoProvider: (payload) => request('/payments/qonto/connect-provider', { method: 'POST', body: payload }),
  refreshQontoConnection: () => request('/payments/qonto/refresh-connection'),
  // Payment links on a reservation/devis + manual poll (specs/payments/online-payments-qonto.md §3.4/§7).
  // specs/payments/deposit-blocks-the-dates.md rule 10 — no type: the server asks for the acompte when there
  // is one, for the whole stay otherwise, and says which in its response.
  sendPaymentRequestEmail: (id) => request(`/payments/reservations/${id}/payment-emails`, { method: 'POST', body: {} }),
  // specs/resources/outside-booking-fiche-page.md rule 34 — mints (or reuses) the stay's link of `type` ('balance' | 'full' | 'deposit') WITHOUT any e-mail: answers
  // `{ id, type, amountCents, url, status, expiresAt, reused }`; the e-mail leaves only on the explicit `sendPaymentRequestOfType(id, type)` that follows, which reuses that same link.
  createStayPaymentLink: (id, type) => request(`/payments/reservations/${id}/payment-links`, { method: 'POST', body: { type } }),
  sendBalanceRequestEmail: (id) => request(`/payments/reservations/${id}/payment-emails`, { method: 'POST', body: { type: 'balance' } }),
  // specs/payments/reservation-payment-ledger.md rule 28 — « Renvoyer la demande » of a ledger row.
  sendPaymentRequestOfType: (id, type) => request(`/payments/reservations/${id}/payment-emails`, { method: 'POST', body: { type } }),
  // specs/payments/payment-link-lifecycle.md rule 42 — « Retirer le lien »; answers `{ link }`, 409 LINK_ALREADY_PAID / STAY_READ_ONLY.
  withdrawPaymentLink: (linkId) => request(`/payments/links/${linkId}/withdraw`, { method: 'POST', body: {} }),
  // Rule 56 — a payment received after a withdrawal by hand: `outcome` 'stay' or 'refunded'; answers `{ link }`.
  settlePaymentLink: (linkId, outcome) => request(`/payments/links/${linkId}/settle`, { method: 'POST', body: { outcome } }),
  sendInstallmentRequest: (id, installmentId) => request(`/payments/reservations/${id}/payment-emails`, { method: 'POST', body: { type: 'installment', installmentId } }),
  pollPayments: () => request('/payments/poll', { method: 'POST' }),
  confirmDevisTransfer: (creditId, payload) => request(`/payments/reconciliation/devis-match/${encodeURIComponent(creditId)}/confirm`, { method: 'POST', body: payload }),
};
