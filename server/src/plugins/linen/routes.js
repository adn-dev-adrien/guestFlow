/**
 * Laundry routes — the laundry-process overlays: trip skips, per-trip manual lines and extra trips.
 * Mounted at `/api/laundry`, a prefix the `linen` plugin owns (specs/plugins/plugins-phase-2-hosts.md rule 15).
 *
 * Separated from `/api/planning` so the mount point matches the resource semantics: a skip
 * is a property of the laundry process, not of a planning view.
 *
 * Specs: specs/linen/linen-laundry-days.md §4.3, specs/linen/skip-laundry-trip.md §4.1 + §4.3, specs/linen/manual-laundry-additions.md §4.3, specs/linen/laundry-inline-quantities.md §4.3,
 * specs/linen/laundry-extra-trip.md §4.3.
 */

const express = require('express');

function buildRouter({ schedule, skips, additions, dropOff, extraTrips }) {
  const router = express.Router();

  // The laundry schedule (specs/linen/linen-laundry-days.md §4.3). Reads reach the reception through the
  // `GET /laundry/*` allowlist entry; PUT and the preview POST stay admin-only.
  router.get('/schedule', schedule.get);
  router.put('/schedule', schedule.set);
  router.post('/schedule/preview', schedule.preview);

  router.get('/skips', skips.listSkips);
  router.post('/skips', skips.addSkip);
  router.delete('/skips/:date', skips.removeSkip);

  // Per-trip manual linen additions (specs/linen/manual-laundry-additions.md §4.3).
  router.get('/manual-additions', additions.listAdditions);

  // The quantity of each item going to the laundry, typed on the Planning card; it derives the manual line
  // (specs/linen/laundry-inline-quantities.md §4.3).
  router.put('/drop-off/:date', dropOff.set);

  // Extra laundry trips on a free date (specs/linen/laundry-extra-trip.md §4.3). `/preview` is declared
  // before the `/:date` routes so it never gets parsed as a date. Writes are admin-only (not in the
  // reception allowlist).
  router.get('/extra-trips', extraTrips.list);
  router.get('/extra-trips/preview', extraTrips.preview);
  router.put('/extra-trips/:date', extraTrips.set);
  router.delete('/extra-trips/:date', extraTrips.remove);

  return router;
}

module.exports = { buildRouter };
