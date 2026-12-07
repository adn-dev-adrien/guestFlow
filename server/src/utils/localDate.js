/**
 * The day it is on the server's clock (specs/accounting/finance-dashboard-redesign.md rule 37).
 *
 * The process runs in the accommodations' time zone (utils/serverTimezone.js sets `TZ`, Europe/Paris
 * by default), so the local calendar day is the operator's day. `toISOString()` is the UTC one: between
 * midnight and 01:00 / 02:00 in Paris it is still yesterday, which made « today » one day behind on the
 * finance page, the payment deadlines and the pace. Every server read of « today » goes through here.
 */

const pad = (n) => String(n).padStart(2, '0');

/** `YYYY-MM-DD` of `date` in the process's local time zone. */
function localIsoDate(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Today, `YYYY-MM-DD`, in the process's local time zone. */
function todayIso() {
  return localIsoDate(new Date());
}

/** `HH:MM` of `date` in the process's local time zone. */
function localHourMinute(date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Today and the time of day from ONE clock read, so a request straddling midnight never mixes two days. `now`: the gesture's own moment. */
function localNow(now = new Date()) {
  return { today: localIsoDate(now), nowTime: localHourMinute(now) };
}

/**
 * Whether a stay is over (specs/planning/calendar-property-parity.md rule 36): its departure SAS is done, whatever the
 * clock says, or — safety net for a stay whose SAS was never done — its departure day is two days behind us. The
 * check-out time plays no part.
 */
function stayHasEnded({ endDate, departureSasDoneAt }, today) {
  if (departureSasDoneAt) return true;
  if (!endDate) return false;
  const limit = new Date(`${today}T12:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() - 2);
  return endDate <= limit.toISOString().slice(0, 10);
}

// Rule 102 — ONE moment per gesture. A caller that injects its `now` (a sale, the guest app's amend, a test at a given hour) runs the
// gesture inside `withNow(now, fn)`; every reader of the clock it reaches — the fiche lock, the extras window, the baseline, the sale
// detail — reads `gestureNow()`, never the wall clock. The core is synchronous (better-sqlite3), so the moment is held for the call.
let gestureMoment = null;
function withNow(now, fn) {
  const previous = gestureMoment;
  if (now != null) gestureMoment = new Date(now instanceof Date ? now.getTime() : now);
  try {
    return fn();
  } finally {
    gestureMoment = previous;
  }
}
const gestureNow = () => (gestureMoment ? new Date(gestureMoment.getTime()) : new Date());

module.exports = {
  localIsoDate, todayIso, localHourMinute, localNow, stayHasEnded, withNow, gestureNow,
};
