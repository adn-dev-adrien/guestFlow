import { request } from './http';

export const dashboardApi = {
  // The server's calendar day (specs/planning/upcoming-reservations-cards.md rule 7).
  getToday: () => request('/today'),
  // The home's two figures of the current month (specs/planning/dashboard-day-strip-and-key-figures.md rule 10).
  getKeyFigures: () => request('/dashboard/key-figures'),
  getGateKeysAlerts: () => request('/dashboard/gate-keys'),
  // Dashboard linen shortage alert. Returns the grouped-by-type list of projected shortages,
  // empty when nothing is in shortage.
  getLinenShortageAlert: () => request('/dashboard/linen-shortage'),
  // Dashboard iCal date-drift approvals — pending date-change proposals on locked iCal
  // reservations (specs/platforms/ical-sync-override-locked-dates.md §4.3).
  getIcalDateDriftAlert: () => request('/dashboard/ical-date-drift'),
  approveIcalDateDrift: (id) => request(`/dashboard/ical-date-drift/${id}/approve`, { method: 'POST' }),
  rejectIcalDateDrift: (id) => request(`/dashboard/ical-date-drift/${id}/reject`, { method: 'POST' }),
  // The stays whose dates a platform changed and whose platform amounts are still to update
  // (specs/platforms/ical-date-change-auto-approval.md rule 11).
  getAmountsToUpdate: () => request('/dashboard/amounts-to-update'),
  markAmountsToUpdateDone: (reservationId) => request(`/dashboard/amounts-to-update/${reservationId}/done`, { method: 'POST' }),
  // The iCal stays nobody filled after an hour (specs/platforms/mail-intake-on-ical-arrival.md rule 7).
  getUnfilledStays: () => request('/dashboard/unfilled-stays'),
  acknowledgeUnfilledStay: (reservationId) => request(`/dashboard/unfilled-stays/${reservationId}/acknowledge`, { method: 'POST' }),
  // Dashboard iCal cancellation approvals — pending deletion proposals when a reservation's
  // UID has fallen out of every source feed (specs/platforms/ical-cancellation-approval.md §4.3).
  getIcalCancellationAlert: () => request('/dashboard/ical-cancellation'),
  // `compensation` (optional) = { expectedAmount, expectedDate, notes } when the platform owes an
  // indemnity for the cancelled stay (specs/payments/cancellation-compensation.md §3.2). Omitted ⇒ the
  // historical delete-only approval.
  approveIcalCancellation: (id, compensation = null) => request(
    `/dashboard/ical-cancellation/${id}/approve`,
    { method: 'POST', body: compensation ? { compensation } : {} },
  ),
  rejectIcalCancellation: (id) => request(`/dashboard/ical-cancellation/${id}/reject`, { method: 'POST' }),
  // Dashboard "new iCal reservations today" — read-only notification of bookings imported via
  // iCal during the current day (specs/planning/dashboard-ical-new-reservations.md).
  getNewReservations: () => request('/dashboard/new-reservations'),
  // The website requests still waiting to be handled, newest first (specs/site/site-booking-notifications.md rule 5).
  getPublicDevisPending: () => request('/dashboard/public-devis-pending'),
  // The online payments recorded in the last 24 h (specs/payments/online-payment-notices.md rule 5).
  getPaymentsReceived: () => request('/dashboard/payments-received'),
  // The cheques to take to the bank (specs/payments/cheque-planned-bank-date.md rule 25).
  getChequesToDeposit: () => request('/dashboard/cheques-to-deposit'),
  // The devis a payment turned into a reservation, and the transfers that name a devis without confirming it (specs/payments/quote-full-or-installments.md rules 18-20).
  getDevisConfirmed: () => request('/dashboard/devis-confirmed'),
  getDevisTransfersToLink: () => request('/dashboard/devis-transfer-to-link'),
  // Stays numbered by the boot repair, listed until checked (specs/reservations/reservation-number-and-search.md rule 15).
  getRepairedReservationNumbers: () => request('/dashboard/repaired-reservation-numbers'),
  acknowledgeRepairedReservationNumber: (id) => request(`/dashboard/repaired-reservation-numbers/${id}/acknowledge`, { method: 'POST' }),
  // Stays whose dates another stay took, told or not, until « Vu » (specs/payments/payment-link-lifecycle.md rule 43).
  getDatesTakenAlerts: () => request('/dashboard/dates-taken'),
  getPaymentDeactivations: () => request('/dashboard/payment-deactivations'),
  acknowledgeDatesTaken: (id) => request(`/dashboard/dates-taken/${id}/acknowledge`, { method: 'POST' }),
  // Échéances de paiement (specs/payments/payment-schedule-and-cancellation.md §3.4 / §3.5). Rows arrive
  // ready to render — the client decides nothing about states, amounts or available actions.
  getPaymentDeadlines: () => request('/dashboard/payment-deadlines'),
  // The home's pinned subjects and « À traiter », counted and ordered by the server
  // (specs/planning/shell-and-home-day-first.md §3.B).
  getAttention: () => request('/dashboard/attention'),
  snoozePaymentDeadline: (id, days) => request(`/dashboard/payment-deadlines/${id}/snooze`, { method: 'POST', body: { days } }),
  remindPaymentDeadline: (id, type) => request(`/dashboard/payment-deadlines/${id}/remind`, { method: 'POST', body: { type } }),
};
