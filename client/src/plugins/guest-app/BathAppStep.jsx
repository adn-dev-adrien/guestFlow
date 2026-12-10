/**
 * BathAppStep — the « Mon bain » step of an outside session's arrival SAS (specs/guest-app/guest-app-link-email.md rule 3): the shared
 * `AppLinkPanel` on the booking's own link. Contributed to the `outsideBooking.arrival.steps` slot, which `hourly-resources` reads; the
 * contribution's `load` is the availability probe — a step the server refuses (resource outside the app, no guest host) is not shown.
 *
 * Props: bookingId, data (the link `load` read, shown without a second read)
 */
import React, { useMemo } from 'react';
import AppLinkPanel from './AppLinkPanel';
import { bathLinkSource } from './appLinkSources';

export default function BathAppStep({ bookingId, data = null }) {
  const source = useMemo(() => bathLinkSource(bookingId), [bookingId]);
  return <AppLinkPanel key={bookingId} source={source} initialLink={data} />;
}
