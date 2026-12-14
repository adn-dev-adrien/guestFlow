/**
 * The pass every scheduled push goes through (specs/guest-app/pwa-push-notifications.md rules 9-12,
 * specs/resources/resource-ignition-and-session-push.md §4).
 *
 * The caller decides WHAT is due (its own query, its own « time reached today and not stamped » check) and hands
 * over one event per push: `{ pref, payload, stamp, label? }`. This pass owns the rest, once for every runner —
 * lodging arrivals and departures, breakfast, the resources' ignition and session start:
 *
 *   - send through `pushService.sendToPref(pref, payload)` (to the users with the preference ON), then `stamp()`
 *     so the event fires once;
 *   - `firstRun = true` (the first pass after boot) **stamps without sending**, so a restart never blasts the
 *     day's already-due events (rule 12) — only events crossing their time while the server runs notify;
 *   - one bad event never aborts the pass: a throw is logged and the next event goes on (an event whose send
 *     threw is not stamped; pushService.sendToPref itself never throws).
 *
 * Returns `{ sent, stamped }`.
 */

async function runScheduledPushPass({
  pushService, events = [], firstRun = false, logger = console, logPrefix = '[scheduledPush]',
} = {}) {
  let sent = 0;
  let stamped = 0;
  for (const event of events) {
    try {
      if (!firstRun) {
        await pushService.sendToPref(event.pref, event.payload);
        sent += 1;
      }
      event.stamp();
      stamped += 1;
    } catch (err) {
      logger.warn(logPrefix, event.label, err && err.message ? err.message : err);
    }
  }
  return { sent, stamped };
}

module.exports = { runScheduledPushPass };
