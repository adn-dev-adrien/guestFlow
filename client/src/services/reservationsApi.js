import { request } from './http';

export const reservationsApi = {
  listPlatformPenalties: (reservationId) => request(`/reservations/${reservationId}/platform-penalties`),
  previewPlatformPenalty: (reservationId, payload) => request(`/reservations/${reservationId}/platform-penalties/preview`, { method: 'POST', body: payload }),
  declarePlatformPenalty: (reservationId, payload) => request(`/reservations/${reservationId}/platform-penalties`, { method: 'POST', body: payload }),
  removePlatformPenalty: (reservationId, penaltyId) => request(`/reservations/${reservationId}/platform-penalties/${penaltyId}`, { method: 'DELETE' }),
  // Resource bookings (complex resources — time slots)
  getResourceBookings: (params) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/resource-bookings?${qs}`);
  },
  getResourceBookingPlanningEvents: (from, to, propertyId) => request(`/resource-bookings/planning-events?from=${from}&to=${to}${propertyId ? `&propertyId=${propertyId}` : ''}`),
  // specs/planning/calendar-bath-sessions.md rule 2 — the hourly-resource sessions of a window, shaped by the server.
  getResourceBookingCalendarItems: (from, to, { signal } = {}) => request(`/resource-bookings/calendar-items?from=${from}&to=${to}`, { signal }),
  getOccupiedSlots: (resourceId, date) => request(`/resource-bookings/occupied-slots?resourceId=${resourceId}&date=${date}`),
  getResourceProposedOptions: (resourceId) => request(`/resource-bookings/proposed-options?resourceId=${resourceId}`),
  // specs/resources/resource-supplements-total-server-side.md rule 21 — the price of a booking draft, written nowhere.
  previewResourceBooking: (draft, { signal } = {}) => request('/resource-bookings/preview', {
    method: 'POST', body: draft, signal, readOnly: true,
  }),
  getResourceBooking: (id) => request(`/resource-bookings/${id}`),
  createResourceBooking: (data) => request('/resource-bookings', { method: 'POST', body: data }),
  updateResourceBooking: (id, data) => request(`/resource-bookings/${id}`, { method: 'PUT', body: data }),
  // specs/emails/stay-confirmation-calendar-invitation.md rule 10 — `notifyClient`: the operator ticked « Prévenir le client par e-mail »; → `{ ok, mail: { sent, warning? } }`.
  deleteResourceBooking: (id, { notifyClient = false } = {}) => request(`/resource-bookings/${id}`, { method: 'DELETE', body: { notifyClient } }),
  // specs/resources/resource-booking-pricing-and-invoicing.md §4.3 — payment, arrival and Qonto invoice of a booking.
  recordResourceBookingPayment: (id, body) => request(`/resource-bookings/${id}/payment`, { method: 'POST', body }),
  clearResourceBookingPayment: (id) => request(`/resource-bookings/${id}/payment`, { method: 'DELETE' }),
  // specs/sas/outside-booking-sas.md §4.3 — the mini SAS of an outside visit: one payload, a quote that writes nothing, one commit, explicit actions on stored lines.
  getResourceVisit: (id) => request(`/resource-bookings/${id}/visit`),
  searchResourceVisitArticles: (id, q = '') => request(`/resource-bookings/${id}/visit/articles?q=${encodeURIComponent(q)}`),
  quoteResourceVisit: (id, body, { signal } = {}) => request(`/resource-bookings/${id}/visit/quote`, {
    method: 'POST', body, signal, readOnly: true,
  }),
  commitResourceVisit: (id, body) => request(`/resource-bookings/${id}/visit`, { method: 'POST', body }),
  patchResourceVisitLine: (id, lineId, body) => request(`/resource-bookings/${id}/visit/lines/${lineId}`, { method: 'PATCH', body }),
  markResourceVisitLineNotTaken: (id, lineId) => request(`/resource-bookings/${id}/visit/lines/${lineId}/not-taken`, { method: 'POST' }),
  getResourceBookingFiche: (id) => request(`/resource-bookings/${id}/fiche`),
  // specs/resources/outside-booking-fiche-page.md rules 26-27 — the fiche's sale (options, adjusted price, reduction, frozen ledger amount), « Marquer payé » and « Modifier » a payment; each answers `{ fiche }`
  // except « Marquer payé » (the existing visit payment, which answers the visit: read the fiche again).
  writeResourceVisitSale: (id, body) => request(`/resource-bookings/${id}/visit/sale`, { method: 'PUT', body }),
  payResourceVisit: (id, body) => request(`/resource-bookings/${id}/visit/payment`, { method: 'POST', body }),
  amendResourceVisitPayment: (id, paymentId, body) => request(`/resource-bookings/${id}/visit/payment/${paymentId}`, { method: 'PATCH', body }),
  setResourceBookingPeople: (id, people) => request(`/resource-bookings/${id}/people`, { method: 'PATCH', body: { people } }),
  getResourceDeparture: (id) => request(`/resource-bookings/${id}/departure`),
  quoteResourceDeparture: (id, body, { signal } = {}) => request(`/resource-bookings/${id}/departure/quote`, {
    method: 'POST', body, signal, readOnly: true,
  }),
  commitResourceDeparture: (id, body) => request(`/resource-bookings/${id}/departure`, { method: 'POST', body }),
  markResourceNoShow: (id) => request(`/resource-bookings/${id}/no-show`, { method: 'POST' }),
  mintVisitPaymentLink: (id, body = {}) => request(`/resource-bookings/${id}/visit/payment-link`, { method: 'POST', body }),
  withdrawVisitPaymentLink: (id, linkId) => request(`/resource-bookings/${id}/visit/payment-link/${linkId}`, { method: 'DELETE' }),
  emailVisitPaymentLink: (id, linkId) => request(`/resource-bookings/${id}/visit/payment-link/${linkId}/email`, { method: 'POST' }),
  issueResourceBookingInvoice: (id) => request(`/resource-bookings/${id}/invoice`, { method: 'POST', body: {} }),
  attachResourceBookingInvoice: (id, body = {}) => request(`/resource-bookings/${id}/invoice/attach`, { method: 'POST', body }),
  getReservations: (params) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/reservations${qs ? `?${qs}` : ''}`);
  },
  // « Rétablir » on a duplicate set aside (rule 22).
  restoreSupersededReservation: (id) => request(`/reservations/${id}/restore`, { method: 'POST' }),
  setAsideReservationAsDuplicate: (id) => request(`/reservations/${id}/set-aside`, { method: 'POST' }),
  // J-7 hooks per property, edited from the J-7 template (rule 17c).
  getReservation: (id) => request(`/reservations/${id}`),
  // Every arrival from today on, grouped by day and detailed, in one call (specs/planning/upcoming-reservations-cards.md rule 6).
  getUpcomingReservations: (day) => request(day ? `/reservations/upcoming?day=${encodeURIComponent(day)}` : '/reservations/upcoming'),
  // Live "jump to a reservation" search by number / name (specs/reservations/reservation-number-and-search.md).
  searchReservations: (q) => request(`/reservations/search?q=${encodeURIComponent(q || '')}`),
  getReservationHistory: (id) => request(`/reservations/${id}/history`),
  // Gate keys (specs/guest-app/gate-access-sowel-connector.md §3.5): the stored key of a stay — the fiche's
  // card and the SAS step (code + QR). Read-only: every action lives in Sowel.
  getReservationGateAccess: (id) => request(`/reservations/${id}/gate-access`),
  calculatePrice: (data) => request('/reservations/calculate-price', { method: 'POST', body: data, readOnly: true }),
  suggestBeds: (data) => request('/reservations/suggest-beds', { method: 'POST', body: data, readOnly: true }),
  // specs/sas/mid-stay-notes.md rule 22 — the « Nouvelle note » items and total, derived by the server.
  previewMidStayNote: (data, { signal } = {}) => request('/reservations/mid-stay-note/preview', {
    method: 'POST', body: data, signal, readOnly: true,
  }),
  computePlatformCommission: (figures) => request('/reservations/platform-commission', { method: 'POST', body: figures, readOnly: true }),
  createReservation: (data) => request('/reservations', { method: 'POST', body: data }),
  updateReservation: (id, data) => request(`/reservations/${id}`, { method: 'PUT', body: data }),
  markPayment: (id, data) => request(`/reservations/${id}/payment`, { method: 'PATCH', body: data }),
  // specs/platforms/platform-statement-after-payout.md §4.3 — the platform statement on a received payout or a locked fiche.
  previewPlatformStatement: (id, statement) => request(`/reservations/${id}/platform-statement/preview`, { method: 'POST', body: statement, readOnly: true }),
  updatePlatformStatement: (id, statement) => request(`/reservations/${id}/platform-statement`, { method: 'PATCH', body: statement }),
  // specs/payments/single-payment-from-the-fiche.md §4.3 — the stay and the complement collected as ONE
  // payment, at a date the operator chooses. `mode` is 'card' | 'cash' | 'undo'.
  // specs/payments/mixed-method-payments.md — `extra` carries `{ expectedAmountCents, tenders, shortfall }` with mode 'split'.
  settleArrivalPayment: (id, mode, date, extra = {}) => request(`/reservations/${id}/arrival-payment`, { method: 'POST', body: { mode, date, ...extra } }),
  // specs/payments/mixed-method-payments.md §4.3 — collect the reste of a split payment, or correct one.
  collectSettlementRemainder: (id, body) => request(`/reservations/${id}/settlements`, { method: 'POST', body }),
  modifySettlement: (id, settlementId, body) => request(`/reservations/${id}/settlements/${settlementId}`, { method: 'PUT', body }),
  takeBackCheque: (id, settlementId) => request(`/reservations/${id}/settlements/${settlementId}/cheque`, { method: 'DELETE' }),
  // specs/sas/arrival-payment-detail-and-adjustment.md §3.2 — what the guest actually handed over. `total`
  // null restores the computed total; the réduction / pourboire is derived and clamped server-side.
  adjustArrivalPayment: (id, total) => request(`/reservations/${id}/arrival-payment`, { method: 'POST', body: { mode: 'adjust', total } }),
  // `unlockPast` — an admin's per-fiche unlock of a past reservation (specs/settings/settings-rationalization.md rule 17a).
  deleteReservation: (id, { unlockPast = false } = {}) => request(`/reservations/${id}${unlockPast ? '?unlockPast=1' : ''}`, { method: 'DELETE' }),
  // Remboursements (specs/payments/reservation-refunds.md §4.3). The register also rides the reservation
  // payload, so the fiche only calls these two on a mutation.
  previewReservationRefund: (id, data) => request(`/reservations/${id}/refunds/preview`, { method: 'POST', body: data }),
  createReservationRefund: (id, data) => request(`/reservations/${id}/refunds`, { method: 'POST', body: data }),
  closeRefundObligation: (id, obligationId, status) => request(`/reservations/${id}/refund-obligations/${obligationId}`, { method: 'PATCH', body: { status } }),
  deleteReservationRefund: (id, refundId) => request(`/reservations/${id}/refunds/${refundId}`, { method: 'DELETE' }),
  getOccupiedDates: (propertyId, from, to, excludeReservationId) => {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (excludeReservationId) params.set('excludeReservationId', excludeReservationId);
    return request(`/reservations/occupied-dates/${propertyId}?${params.toString()}`);
  },
  // Échéancier d'une réservation directe (specs/payments/direct-installments.md §4.3). Each answers `{ installmentPlan }`.
  putInstallments: (id, body) => request(`/reservations/${id}/installments`, { method: 'PUT', body }),
  deleteInstallments: (id) => request(`/reservations/${id}/installments`, { method: 'DELETE' }),
  markInstallmentPaid: (id, installmentId, body) => request(`/reservations/${id}/installments/${installmentId}/payment`, { method: 'POST', body }),
  // Cancellation compensations (specs/payments/cancellation-compensation.md §4.3). The month filters only the
  // received ones — a pending compensation has no accounting date, so it is always returned.
  getSaleDetail: (reservationId) => request(`/reservations/${reservationId}/sale-detail`),
  quoteExtraSale: (reservationId, payload) => request(`/reservations/${reservationId}/extras/quote`, { method: 'POST', body: payload }),
  sellExtra: (reservationId, payload) => request(`/reservations/${reservationId}/extras`, { method: 'POST', body: payload }),
  patchExtraLine: (reservationId, ref, payload) => request(`/reservations/${reservationId}/extras/${encodeURIComponent(ref)}`, { method: 'PATCH', body: payload }),
  // Arrival / departure SAS (specs/sas/arrival-departure-sas.md). One GET to assemble the wizard
  // data, one POST to commit each SAS (single write, no per-step persistence).
  // `mode` matters: the server hides the departure ménage step when the cleaning is already sold,
  // and skips the arrival-only resource-scheduling payload (specs/sas/sas-departure-mode-param.md).
  getReservationSas: (id, mode) => request(
    `/reservations/${encodeURIComponent(id)}/sas${mode ? `?mode=${encodeURIComponent(mode)}` : ''}`,
  ),
  // specs/sas/sas-arrival-total-server-side.md rule 3 — the recap of a draft (the commit body), priced by
  // the server and written nowhere. `signal` lets a newer draft abort a stale request (rule 18).
  previewArrivalSas: (id, body, { signal } = {}) => request(`/reservations/${encodeURIComponent(id)}/sas/arrival/preview`, {
    method: 'POST', body, signal, readOnly: true,
  }),
  commitArrivalSas: (id, body) => request(`/reservations/${encodeURIComponent(id)}/sas/arrival`, { method: 'POST', body }),
  previewDepartureSas: (id, body, { signal } = {}) => request(`/reservations/${encodeURIComponent(id)}/sas/departure/preview`, {
    method: 'POST', body, signal, readOnly: true,
  }),
  commitDepartureSas: (id, body) => request(`/reservations/${encodeURIComponent(id)}/sas/departure`, { method: 'POST', body }),
  // Weather-alert page for the arrival SAS (specs/guest-app/checkin-weather-alerts.md). Fired in the
  // background when the check-in opens; returns { configured, resolved, department, alerts:[] }.
  getReservationWeatherAlerts: (id) => request(`/reservations/${encodeURIComponent(id)}/weather-alerts`),
  cancelReservation: (id, payload) => request(`/reservations/${id}/cancel`, { method: 'POST', body: payload }),
  // What the cancel would keep and write off, from its own figures (specs/payments/payment-schedule-and-cancellation.md rule 60).
  getCancellationPreview: (id) => request(`/reservations/${id}/cancel-preview`),
};
