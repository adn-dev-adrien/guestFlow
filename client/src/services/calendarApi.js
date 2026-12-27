import { request } from './http';

export const calendarApi = {
  setPlatformColor: (platformKey, color) => request(`/platforms/${encodeURIComponent(platformKey)}/color`, { method: 'PUT', body: { color } }),
  // The one read both calendars share: stays + closures of a range, every bar shaped by the server
  // (specs/planning/calendar-property-parity.md rule 1). `propertyId` restricts it to one logement.
  getCalendar: ({ from, to, propertyId, signal }) => {
    const qs = new URLSearchParams({ from, to, ...(propertyId ? { propertyId } : {}) });
    return request(`/calendar?${qs}`, { signal });
  },
  // The stamp of each range, to learn which loaded months changed without downloading them (rule 37).
  getCalendarStamps: ({ ranges, propertyId, signal }) => {
    const qs = new URLSearchParams({ ranges: ranges.map(({ from, to }) => `${from}:${to}`).join(','), ...(propertyId ? { propertyId } : {}) });
    return request(`/calendar/stamps?${qs}`, { signal });
  },
  // Canonical platform-name list for the dropdowns (built-ins ∪ DB platforms, incl. iCal-added).
  // specs/platforms/ical-platforms-in-dropdowns.md.
  getPlatforms: () => request('/platforms'),
  // Paramètres → Plateformes (specs/settings/settings-rationalization.md rule 17).
  getPlatformSettings: () => request('/platforms/settings'),
  savePlatformSettings: (platforms) => request('/platforms/settings', { method: 'PUT', body: { platforms } }),
  // Public holidays — server-computed for the given years; returns [{ date, label }].
  getPublicHolidays: (years) => request(`/public-holidays?years=${[...new Set(years)].join(',')}`),
  getCalendarNotes: (propertyId, from, to) => {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    return request(`/calendar-notes/${propertyId}?${params}`);
  },
  upsertCalendarNote: (propertyId, date, note) => request(`/calendar-notes/${propertyId}/${date}`, { method: 'PUT', body: { note } }),
  deleteCalendarNote: (propertyId, date) => request(`/calendar-notes/${propertyId}/${date}`, { method: 'DELETE' }),
  // iCal Export
  getIcalToken: (propertyId) => request(`/ical/token/${propertyId}`),
  // Grouped platform listings (specs/platforms/grouped-platform-listings.md §4.3).
  getIcalListings: () => request('/ical-listings'),
  getPropertyIcalListings: (propertyId) => request(`/properties/${propertyId}/ical-listings`),
  createIcalListing: (data) => request('/ical-listings', { method: 'POST', body: data }),
  updateIcalListing: (id, data) => request(`/ical-listings/${id}`, { method: 'PUT', body: data }),
  deleteIcalListing: (id) => request(`/ical-listings/${id}`, { method: 'DELETE' }),
  regenerateIcalListingToken: (id) => request(`/ical-listings/${id}/regenerate-token`, { method: 'POST' }),
  // Prices to type on the platforms (specs/platforms/grouped-listing-price-grid.md §4.3).
  getListingPriceGrid: (id) => request(`/ical-listings/${id}/price-grid`),
  markListingPricesReported: (id, stamp) => request(`/ical-listings/${id}/price-grid/reported`, { method: 'POST', body: { stamp } }),
  saveIcalListingSource: (id, platformKey, data) =>
    request(`/ical-listings/${id}/sources/${encodeURIComponent(platformKey)}`, { method: 'PUT', body: data }),
  deleteIcalListingSource: (id, platformKey) =>
    request(`/ical-listings/${id}/sources/${encodeURIComponent(platformKey)}`, { method: 'DELETE' }),
  syncIcalListingSource: (id, platformKey) =>
    request(`/ical-listings/${id}/sources/${encodeURIComponent(platformKey)}/sync`, { method: 'POST' }),
  // The laundry cards of the Planning for [from, to] (specs/linen/linen-laundry-days.md §4.3): `{ days: { date: card } }`
  // holding only the dates to draw, each card ready to render — the weekly bed-linen summary, the
  // « disponible après ce dépôt » projection, the skips, manual lines and extra trips in one answer.
  // Both bounds are required; any window, past or future.
  getLaundryPlanningDays: ({ from, to }) =>
    request(`/planning/laundry/days?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  // Kept for `linen` 1.1.x, still installable from the registry: its own server answers these two URLs
  // (specs/linen/linen-laundry-days.md §4.2). `linen` 1.2.0 does not call them; remove at the next major SDK.
  getLaundryPlanningSummary: ({ from, to } = {}) => {
    const params = [`from=${encodeURIComponent(from)}`];
    if (to) params.push(`to=${encodeURIComponent(to)}`);
    return request(`/planning/laundry?${params.join('&')}`);
  },
  getLinenInventory: () => request('/planning/linen-inventory'),
  // Per-day breakfast list (specs/options/breakfast-option-and-planning-card.md §4.3). Returns the
  // dates in [from, to] where ≥1 reservation has the breakfast option AND the customer is
  // present in the morning (= `startDate < D AND endDate >= D`). Payload:
  // `{ breakfastByDate: { 'YYYY-MM-DD': { items: [{ clientName, propertyName, persons }], totalPersons } } }`.
  getBreakfastPlanningSummary: ({ from, to }) =>
    request(`/planning/breakfast?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  // The home's day lists in one call (specs/planning/dashboard-planning-scroll.md rules 1-3): today's departures
  // and arrivals, and the next arrival day when nobody arrives. Payload:
  // `{ today, departures, arrivals, nextArrival: null | { date, label, relativeLabel, reservations } }`.
  getPlanningToday: () => request('/planning/today'),
  // Every day of a window of at most 31 days, cards and cleaning alerts included (rules 8-9). Payload:
  // `{ from, to, today, days: [{ date, label, shortLabel, isToday, isPast, arrivals, departures, breakfast,
  // optionCards }], alerts: { arrivals, departures } }`.
  getPlanningDays: ({ from, to, propertyId }) =>
    request(`/planning/days?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${propertyId ? `&propertyId=${encodeURIComponent(propertyId)}` : ''}`),
  // Toggle the « préparé » flag of one option-card occurrence (specs/options/option-planning-card.md §3.5).
  setPlanningOptionCardDone: ({ reservationId, optionId, date, time, done }) =>
    request('/planning/option-cards/done', {
      method: 'POST',
      body: { reservationId, optionId, date, time, done },
    }),
  // Resource-driven planning cards (specs/resources/resource-hourly-scheduling.md §3.4). One card per session of a
  // « carte planning » resource whose date ∈ [from, to]. Payload:
  // `{ resourceCardsByDate: { 'YYYY-MM-DD': { items: [{ reservationId, resourceId, name, clientName, propertyName, date, start, end, done }] } } }`.
  getPlanningResourceCards: ({ from, to, propertyId }) =>
    request(`/planning/resource-cards?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${propertyId ? `&propertyId=${propertyId}` : ''}`),
  // `kind: 'ignition'` ticks the « démarrer » task rather than the session's « préparé »
  // (specs/resources/resource-ignition-task.md §4.3).
  // An outside booking's ignition is addressed by `bookingId` (rule 8).
  setPlanningResourceCardDone: ({ reservationId, bookingId, resourceId, lineId, date, start, done, kind }) =>
    request('/planning/resource-cards/done', {
      method: 'POST',
      body: bookingId != null
        ? { bookingId, done, kind }
        : { reservationId, resourceId, lineId, date, start, done, ...(kind ? { kind } : {}) },
    }),
  getEstablishmentClosures: (params = {}) => {
    const filtered = Object.entries(params)
      .filter(([, v]) => v != null && v !== '')
      .reduce((acc, [k, v]) => { acc[k] = String(v); return acc; }, {});
    const qs = new URLSearchParams(filtered).toString();
    return request(`/establishment-closures${qs ? `?${qs}` : ''}`);
  },
  // specs/payments/payment-link-lifecycle.md rules 41, 49 — what a closure would meet: `{ reservations, requests, devis }`.
  getClosureConflicts: ({ propertyId = null, startDate, endDate }) => {
    const qs = new URLSearchParams({ ...(propertyId != null ? { propertyId: String(propertyId) } : {}), startDate, endDate }).toString();
    return request(`/establishment-closures/conflicts?${qs}`);
  },
  createEstablishmentClosure: (data) => request('/establishment-closures', { method: 'POST', body: data }),
  updateEstablishmentClosure: (id, data) => request(`/establishment-closures/${id}`, { method: 'PUT', body: data }),
  deleteEstablishmentClosure: (id) => request(`/establishment-closures/${id}`, { method: 'DELETE' }),

  // specs/pricing/hourly-absences.md — the operator's absences, date and hour.
  getAbsences: () => request('/absences'),
  // specs/pricing/closures-absences-split.md rule 19 — the lines of both sections, composed by the server.
  getClosuresWording: () => request('/absences/wording'),
  getAbsenceConflicts: ({ startAt, endAt, excludeId }) => request(`/absences/conflicts?${new URLSearchParams({ startAt, endAt, ...(excludeId ? { excludeId } : {}) })}`),
  createAbsence: (data) => request('/absences', { method: 'POST', body: data }),
  updateAbsence: (id, data) => request(`/absences/${id}`, { method: 'PUT', body: data }),
  deleteAbsence: (id) => request(`/absences/${id}`, { method: 'DELETE' }),
};
