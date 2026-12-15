import { request, reach, SESSION_MESSAGE } from './http';

// Query string of the Suivi financier: window, logement and detail options; empty values are left out.
function financeQuery(params) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value != null && value !== '') q.set(key, String(value)); });
  return q.toString();
}

export const financeApi = {
  // `fiscalYear` = END year of the exercise to report on (specs/accounting/fiscal-year-and-nights-sold.md §4.3).
  // Omitted → the server answers on the current exercise.
  // specs/accounting/finance-dashboard-redesign.md §4.3 — the Suivi financier and the table behind each tile.
  getFinanceDashboard: (params = {}) => request(`/finance/dashboard?${financeQuery(params)}`),
  // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 21-26 — what the bank is still to receive, by client.
  getIncomingPayments: ({ recent = false } = {}) => request(`/finance/incoming${recent ? '?recent=1' : ''}`),
  getFinanceDashboardDetail: (tile, params = {}) => request(`/finance/dashboard/detail/${encodeURIComponent(tile)}?${financeQuery(params)}`),
  // specs/accounting/finance-channels-and-stays.md §4.3 — « Répartition des séjours » of « Canaux et séjours »: `{ fiscalYear, propertyId }`, the exercise only.
  getFinanceStayProfile: (params = {}) => request(`/finance/stay-profile?${financeQuery(params)}`),
  // specs/accounting/platform-monthly-nights-and-revenue.md §4.3 — « Canaux et séjours »: `{ exercice, logement, rang }` (rang: 1 | 2 | all).
  getPlatformsMonthly: (params = {}) => request(`/finance/platforms-monthly?${financeQuery(params)}`),
  // specs/accounting/finance-data-checks.md §4.3 — « À vérifier » of the exercise: `{ fiscalYear, propertyId }`.
  getFinanceDataChecks: (params = {}) => request(`/finance/data-checks?${financeQuery(params)}`),
  // specs/accounting/finance-data-checks.md rule 24 — accept (or restore) the missing tourist tax of one stay.
  setTouristTaxMissingAccepted: (reservationId, accepted) => request(`/finance/data-checks/tourist-tax-missing/${reservationId}`, { method: 'PATCH', body: { accepted } }),
  // specs/pricing/booking-pace-readability.md §4.3 — réservations à date vs last year (`horizon`: year | rolling), and one month's answer and curve.
  getFinancePace: (params = {}) => request(`/finance/pace?${financeQuery(params)}`),
  getFinancePaceMonth: (month, params = {}) => request(`/finance/pace/${encodeURIComponent(month)}?${financeQuery(params)}`),
  getFinanceGoalContext: () => request('/finance/goal-context'),
  // specs/accounting/vat-optional-mode.md rules 35-44 — the franchise threshold card (`{ applies: false }` outside the franchise).
  getVatFranchise: () => request('/finance/vat-franchise'),
  getTouristTaxExtraction: (month) => request(`/finance/tourist-tax?month=${encodeURIComponent(month)}`),
  // specs/tourist-tax/tourist-tax-declared-checkbox.md — tick / untick « Déclarée » for one reservation.
  setTouristTaxDeclared: (reservationId, declared, { addedGuests = false, propertyId = null } = {}) => request(`/finance/tourist-tax/${reservationId}/declared`, { method: 'PATCH', body: { declared, addedGuests, ...(propertyId == null ? {} : { propertyId }) } }),
  // specs/tourist-tax/tourist-tax-report-v2.md §4.3 — the report over a month, quarter, year or du / au, by logement and
  // declaration status: `{ period, month | quarter | year | from + to, propertyId, declaration }`.
  // specs/tourist-tax/tourist-tax-report-v2.md rule 57 — « Marquer {logement} déclaré »: ONE call ticks that logement's declarable rows
  // of the window (the same query as the report, the logement in the path).
  declareTouristTaxProperty: (propertyId, params = {}) => request(`/finance/tourist-tax/property/${propertyId}/declared?${financeQuery(params)}`, { method: 'POST' }),
  // specs/tourist-tax/tourist-tax-declaration-due-alert.md §4.3 — the (month, logement) declarations still to make, for the home's card.
  getTouristTaxDeclarationsDue: () => request('/finance/tourist-tax/declarations-due'),
  getTouristTaxReport: (params = {}) => request(`/finance/tourist-tax/report?${financeQuery(params)}`),
  // The CSV of the same selection (`view`: 'list' | 'night'), saved under the server's file name. A refusal
  // throws the server's French reason.
  downloadTouristTaxReportCsv: async (params = {}, view = 'list') => {
    const res = await reach(`/finance/tourist-tax/report.csv?${financeQuery({ ...params, view })}`);
    if (!res.ok) {
      // specs/tourist-tax/tourist-tax-report-v2.md rule 36 (review R1-06) — the refusals read as everywhere else: a lost session
      // says « Session expirée. » and sends the app back to the login; a code alone never reaches the operator.
      const parsed = await res.json().catch(() => null);
      if (res.status === 401) {
        window.dispatchEvent(new CustomEvent('guestflow:unauthenticated'));
        throw Object.assign(new Error(SESSION_MESSAGE), { status: 401 });
      }
      const said = parsed && (parsed.message || (/^[A-Z0-9_]+$/.test(String(parsed.error || '')) ? '' : parsed.error));
      throw Object.assign(new Error(said || 'Téléchargement impossible.'), { status: res.status });
    }
    const blob = await res.blob();
    const match = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = match ? match[1] : 'taxe-de-sejour.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return a.download;
  },
  // Accounting (read-only; admin + accountant)
  getAccountingSales: (month, year) => request(`/accounting/sales?month=${month}&year=${year}`),
  getAccountingPlatforms: (month, year) => request(`/accounting/platforms?month=${month}&year=${year}`),
  // specs/accounting/accounting-synthesis.md §4.3 — `{ period: 'month'|'quarter'|'fy'|'custom', month, quarter, fiscalYear, from, to }`;
  // only the keys given are sent, the server judges them (400 `{ error }` with the French refusal).
  getAccountingSynthesis: (params = {}) => {
    const query = new URLSearchParams();
    ['period', 'month', 'quarter', 'fiscalYear', 'from', 'to'].forEach((key) => {
      if (params[key] != null && params[key] !== '') query.set(key, String(params[key]));
    });
    const qs = query.toString();
    return request(`/accounting/synthesis${qs ? `?${qs}` : ''}`);
  },
  downloadAccountingSalesCsv: async (month, year) => {
    // specs/accounting/accounting-synthesis.md rule 48 — the app's own download: the server stamps « Dernier export CSV ».
    const res = await reach(`/accounting/sales.csv?month=${month}&year=${year}`, { headers: { 'X-GuestFlow-Download': '1' } });
    if (!res.ok) throw new Error("Impossible de générer le CSV.");
    return res.blob();
  },
  // Per-platform commission accounting config — admin + accountant (PUT whitelisted on the
  // accountant role guard, see middleware/enforceRoleAccess.js).
  // accounting-platform-commission-and-no-deposit.md §4.3.
  getPlatformAccounts: () => request('/accounting/platform-accounts'),
  // Pass the raw payload — the `request` helper above JSON.stringifies it once. The earlier
  // version of this line also called JSON.stringify, which produced a double-encoded body
  // (`"{\"defaultAccount\":...}"`) → body-parser rejected with 400, no row ever got persisted,
  // and the page silently appeared to save while actually doing nothing (see 2026-06-05 bug
  // report).
  savePlatformAccounts: (payload) => request('/accounting/platform-accounts', { method: 'PUT', body: payload }),
  // Rescan the union of `ical_sources` + `reservations.platform` so any platform that wasn't
  // ramassée at boot (e.g. fresh manual reservation) appears on the page without a server
  // restart. Returns `{ defaultAccount, vatRateCommission, platforms, newCount }`.
  refreshPlatformAccounts: () => request('/accounting/platform-accounts/refresh', { method: 'POST' }),
  getCancellationCompensations: (month, year) => request(`/accounting/cancellation-compensations?month=${month}&year=${year}`),
  createCancellationCompensation: (payload) => request('/accounting/cancellation-compensations', { method: 'POST', body: payload }),
  updateCancellationCompensation: (id, payload) => request(`/accounting/cancellation-compensations/${id}`, { method: 'PUT', body: payload }),
  receiveCancellationCompensation: (id, payload) => request(`/accounting/cancellation-compensations/${id}/receive`, { method: 'POST', body: payload }),
  reopenCancellationCompensation: (id) => request(`/accounting/cancellation-compensations/${id}/reopen`, { method: 'POST' }),
  deleteCancellationCompensation: (id) => request(`/accounting/cancellation-compensations/${id}`, { method: 'DELETE' }),
};
