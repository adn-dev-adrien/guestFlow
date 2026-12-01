/**
 * useDepartureQuote — the departure SAS of a session as the server quotes it for the draft the operator keeps editing (specs/resources/outside-booking-fiche-page.md rule 39): the lines,
 * the totals and what the departure collects (`collect`), written nowhere. Built on the SDK's `useLatestPreview` like `useVisitQuote`: only the latest request counts, the screen renders
 * the answer and never estimates.
 *
 *   bookingId — the booking being opened
 *   draft     — `{ options: [{ articleRef, quantity, offered }], missing: [{ itemId, quantity }] }`, or `null` while there is nothing to ask (no request)
 *   enabled   — false when the dialog is closed
 *   version   — the document's version: a change made elsewhere asks the same draft again
 *
 * Returns `{ departure, refusals, pending, failed, fresh, error, refusal, retry }` — the same reading as `useVisitQuote`.
 */
import { useCallback } from 'react';
import { api, useLatestPreview } from '../sdk';

const REFUSAL_STATUSES = [400, 409];

export default function useDepartureQuote({
  bookingId, draft, enabled, version = 0, reuseOnReenable = false,
}) {
  const fetcher = useCallback((body, options) => api.quoteResourceDeparture(bookingId, body, options).then((res) => res.departure), [bookingId]);
  const {
    data, pending, error, failed, fresh, retry, answerKey, draftKey,
  } = useLatestPreview({
    fetcher, draft, enabled: Boolean(enabled && draft && bookingId), scope: `${bookingId}:${version}`, resetKey: enabled ? `open:${bookingId}` : 'closed', reuseOnReenable,
  });
  const refused = Boolean(error) && REFUSAL_STATUSES.includes(error.status);
  return {
    departure: refused ? null : data,
    refusals: !refused && data && Array.isArray(data.refusals) ? data.refusals : [],
    pending,
    failed,
    error: refused ? null : error,
    refusal: refused ? error.message : null,
    fresh,
    answerKey,
    draftKey,
    retry,
  };
}
