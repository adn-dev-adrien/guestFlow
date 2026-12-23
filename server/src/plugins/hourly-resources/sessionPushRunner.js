/**
 * The ignition and session-start pushes of the resources that show on the planning
 * (specs/resources/resource-ignition-and-session-push.md §3.2-§3.5).
 *
 * One pass looks at the day: for every session of the one list (`sessionList`, stay and outside) it finds the pushes whose time is
 * reached today and that are not in `hourly_resource_push_log`, hands them to the core's `scheduledPushPass` — the same engine as the
 * lodging arrival / departure and the breakfast — and records each in the log once the pass stamps it. The first pass after boot
 * records without sending (rule 11): a restart never floods, and nothing is caught up.
 *
 *   ignition  « Allumer <resource> à <HH:MM> », at the ignition moment, or the evening before at the reminder time when it falls
 *             before 08:00 (rule 5); never when the resource is still hot (rule 4) or already lit (rule 6).
 *   start     « <resource> <HH:MM> » at the session's start (rule 8).
 *
 * Pure + injectable: `now`, `firstRun`, `pushService`, `runPass`, the log and the reminder time are arguments.
 */

const sdk = require('../sdk');
const {
  ignitionMoment, ignitionPushAt, stillHot, shiftDate, absoluteMinutes,
} = require('./ignition');

const { localIsoDate, localHourMinute } = sdk.coreModule('localDate');

const IGNITION_PREF = 'resource-ignition';
const START_PREF = 'resource-session-start';
const PRUNE_AFTER_DAYS = 60;
// A gap longer than this between two passes (plugin turned off then on, licence lapsed, event loop stalled) is treated like a restart:
// the next pass records without sending (rule 11), so reactivating the plugin at 18:00 doesn't fire the whole day at once.
const RESUME_GAP_MS = 3 * 60 * 1000;

const CLOCK = /^\d{2}:\d{2}$/;
const dayMonth = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

// « aujourd'hui » / « demain » / « le 14/12 », seen from the day the push leaves.
function dayWord(sessionDate, today) {
  if (sessionDate === today) return 'aujourd’hui';
  if (sessionDate === shiftDate(today, 1)) return 'demain';
  return `le ${dayMonth(sessionDate)}`;
}

const placeOf = (session) => session.place || (session.source === 'outside' ? 'hors séjour' : '');
const whoOf = (session) => [session.client, placeOf(session)].filter(Boolean).join(' · ');

const keyOf = (kind, s) => ({
  kind, source: s.source, sourceId: s.sourceId, resourceId: s.resourceId, date: s.date, start: s.start,
});
const tagOf = (key) => `guestflow-resource-${key.kind}-${key.source}-${key.sourceId}-${key.resourceId}-${key.date}-${key.start}`;

// Outside: the visit's arrival SAS, opened by the same deep link as the planning's. Stay: its SAS was the stay's own — the stay.
const startUrl = (s) => (s.source === 'outside' ? `/passages/${s.bookingId}?sas=arrival` : `/reservations/${s.reservationId}`);

async function runSessionPush({
  sessionList, log, pushService, runPass, reminderTime, now = new Date(), firstRun = false, logger = console,
} = {}) {
  const today = localIsoDate(now);
  const nowHHMM = localHourMinute(now);
  const sessions = sessionList.all();
  const siblings = new Map();
  sessions.forEach((s) => {
    const list = siblings.get(Number(s.resourceId)) || [];
    list.push(s);
    siblings.set(Number(s.resourceId), list);
  });
  const nowAt = absoluteMinutes(today, nowHHMM);
  const sentAt = now.toISOString();
  const queued = new Set();
  // Rule 12: once per key — two lines of the same resource at the same hour of one stay make one push, not two in one pass.
  const fresh = (key) => {
    const id = tagOf(key);
    if (queued.has(id) || log.has(key)) return false;
    queued.add(id);
    return true;
  };
  const eventOf = (key, pref, payload, label) => ({
    pref,
    label,
    payload: { ...payload, tag: tagOf(key) },
    stamp: () => log.record(key, !firstRun, sentAt),
  });

  const events = [];
  for (const s of sessions) {
    const at = s.ignitionDone ? null : ignitionPushAt(s, s, reminderTime());
    const startAt = absoluteMinutes(s.date, s.start);
    // Rule 13: nothing to light once the session has begun, no start push once it is over (entered or moved after the fact).
    // resource-advised-ignition rule 6: a push moment already past leaves at once, whichever day it fell on.
    const pushAt = at ? absoluteMinutes(at.date, at.time) : null;
    if (at && pushAt != null && pushAt <= nowAt && startAt != null && nowAt < startAt
      && !stillHot({ session: s, siblings: siblings.get(Number(s.resourceId)), heatRetentionMinutes: s.heatRetentionMinutes })) {
      const key = keyOf('ignition', s);
      if (fresh(key)) {
        events.push(eventOf(key, IGNITION_PREF, {
          title: `Allumer ${s.resourceName} à ${at.lightAt}`,
          body: `Séance ${dayWord(s.date, today)} ${s.start} — ${whoOf(s)}`,
          url: `/planning?date=${(ignitionMoment(s, Number(s.heatUpMinutes) || 0, s.ignitionLeadMinutes) || at).date}`,
        }, `ignition ${s.source} ${s.sourceId}`));
      }
    }
    const endOnDay = CLOCK.test(s.end || '') ? absoluteMinutes(s.date, s.end) : startAt;
    const endAt = endOnDay != null && startAt != null && endOnDay < startAt ? endOnDay + 24 * 60 : endOnDay; // a session past midnight
    if (s.date === today && CLOCK.test(s.start) && s.start <= nowHHMM && endAt != null && nowAt <= endAt) {
      const key = keyOf('start', s);
      if (fresh(key)) {
        events.push(eventOf(key, START_PREF, {
          title: `${s.resourceName} ${s.start}`,
          body: whoOf(s),
          url: startUrl(s),
        }, `start ${s.source} ${s.sourceId}`));
      }
    }
  }

  const result = await runPass({
    pushService, events, firstRun, logger, logPrefix: '[hourly-resources:sessionPush]',
  });
  log.prune(new Date(now.getTime() - PRUNE_AFTER_DAYS * 24 * 60 * 60 * 1000).toISOString());
  return { ...result, firstRun };
}

/**
 * The per-minute job. The first pass after boot is the `firstRun` one, as the core's runners flag it — and so is the first pass
 * after a gap (the plugin was off: its ticks were skipped), and a pass still running when the next tick arrives is skipped.
 */
function createSessionPushJob(deps) {
  const clock = deps.clock || (() => new Date());
  let lastPassAt = null;
  let inProgress = false;
  return async function job() {
    if (inProgress) return null;
    inProgress = true;
    const now = clock();
    const firstRun = lastPassAt == null || now.getTime() - lastPassAt > RESUME_GAP_MS;
    lastPassAt = now.getTime();
    try {
      return await runSessionPush({ ...deps, now, firstRun });
    } finally {
      inProgress = false;
    }
  };
}

module.exports = {
  runSessionPush, createSessionPushJob, IGNITION_PREF, START_PREF, startUrl, RESUME_GAP_MS,
};
