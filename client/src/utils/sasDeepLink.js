/**
 * SAS deep-link parsing for push notifications (specs/guest-app/pwa-push-notifications.md §3.3 rule 10,
 * specs/resources/resource-ignition-and-session-push.md rule 8).
 *
 * An arrival/departure push targets `/planning?sas=arrival|departure&reservationId=:id`; a session-start push
 * targets `/passages/:id?sas=arrival`, whose id is the page's own (path). The page reads these params on mount and
 * opens the matching SAS. This helper validates + extracts them.
 *
 * @param {URLSearchParams} searchParams
 * @param {{ idParam?: string|null, modes?: string[] }} [options]
 *   idParam: the query param naming the record (default `reservationId`); null when the page already knows it.
 *   modes: the SAS modes the page opens (default arrival + departure).
 * @returns {{ mode: string, [idParam]: number } | null} null when absent/invalid.
 */
export function readSasDeepLink(searchParams, { idParam = 'reservationId', modes = ['arrival', 'departure'] } = {}) {
  if (!searchParams || typeof searchParams.get !== 'function') return null;
  const mode = searchParams.get('sas');
  if (!modes.includes(mode)) return null;
  if (idParam === null) return { mode };
  const id = Number(searchParams.get(idParam));
  return Number.isFinite(id) && id > 0 ? { mode, [idParam]: id } : null;
}

/**
 * Breakfast deep-link parsing (specs/sas/sas-breakfast-bread-and-push.md rule 10).
 *
 * A breakfast push targets `/planning?breakfast=:id&date=YYYY-MM-DD`; the Planning page opens the
 * preparation popup for that reservation/day.
 *
 * @param {URLSearchParams} searchParams
 * @returns {{ reservationId: number, date: string } | null} null when absent/invalid.
 */
export function readBreakfastDeepLink(searchParams) {
  if (!searchParams || typeof searchParams.get !== 'function') return null;
  const reservationId = Number(searchParams.get('breakfast'));
  const date = String(searchParams.get('date') || '');
  if (Number.isFinite(reservationId) && reservationId > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { reservationId, date };
  }
  return null;
}
