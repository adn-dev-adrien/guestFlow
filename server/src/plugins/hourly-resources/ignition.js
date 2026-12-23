/**
 * When must the operator light a resource, and when is the reminder sent?
 * specs/resources/resource-ignition-task.md §3 (the planning card) and
 * specs/resources/resource-ignition-and-session-push.md rules 3-6 (the push).
 *
 * Pure: a session is `{ date: 'YYYY-MM-DD', start: 'HH:MM', end, ignitionDone }`, the thermal settings are the
 * resource's own (`heatUpMinutes`, `heatRetentionMinutes`). Times are the operator's wall clock, in plain minutes.
 */

const MINUTES_PER_DAY = 1440;
// The operator's day starts at 08:00: before that, « allumer le matin même » is not a thing — the fire has to be
// lit the evening before (resource-ignition-task rule 2). A 09:00 session with 8 h of heat-up ignites at 01:00,
// which is « la veille » in practice even though the clock says the same calendar day.
const DAY_START_MINUTES = 8 * 60;

const toMinutes = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const toHhmm = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const shiftDate = (iso, days) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
// Absolute minutes since an arbitrary epoch, so « the evening before » compares with « this morning ».
const absoluteMinutes = (dateIso, hhmm) => {
  const minutes = toMinutes(hhmm);
  if (minutes == null) return null;
  return Math.round(new Date(`${dateIso}T00:00:00Z`).getTime() / 60000) + minutes;
};

/**
 * The planning card's moment (resource-ignition-task rules 1-2): null when the resource is lit that very morning
 * (nothing to remind) or has no heat-up; otherwise the earlier day the card lands on.
 */
function ignitionMoment(session, heatUpMinutes, leadMinutes = heatUpMinutes) {
  const start = toMinutes(session.start);
  if (start == null || heatUpMinutes <= 0) return null;
  // The advised lead (resource-advised-ignition rule 2), the heat-up when none is set; minutes relative to the session's own midnight.
  const shifted = start - leadMinutes;
  if (shifted >= DAY_START_MINUTES) return null; // lit that very morning — nothing to remind
  if (shifted >= 0) {
    // Ignition in the small hours: the task belongs to the previous EVENING, so it lands on the
    // previous day with no time → bottom of that day's stream (the planning's time-less slot).
    return { date: shiftDate(session.date, -1), time: null, at: toHhmm(shifted), dayOffset: 1 };
  }
  const daysBefore = Math.ceil(-shifted / MINUTES_PER_DAY);
  const minuteOfDay = ((shifted % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const at = toHhmm(minuteOfDay);
  return { date: shiftDate(session.date, -daysBefore), time: at, at, dayOffset: daysBefore };
}

/**
 * « Still hot »: another session of the SAME resource ends within the retention window before this one starts
 * (resource-ignition-task rule 3) — the resource kept its heat, nothing to light.
 */
function stillHot({ session, siblings, heatRetentionMinutes }) {
  if (heatRetentionMinutes <= 0) return false;
  const startAt = absoluteMinutes(session.date, session.start);
  if (startAt == null) return false;
  return siblings.some((other) => {
    if (other === session) return false;
    const endAt = absoluteMinutes(other.date, other.end || other.start);
    if (endAt == null || endAt > startAt) return false;
    return startAt - endAt <= heatRetentionMinutes;
  });
}

/**
 * When the ignition push leaves (push rule 5): `{ date, time, lightAt }`, or null when the resource has no heat-up.
 * The ignition moment itself, when it falls at or after 08:00 of its day; the evening before it, at the reminder
 * time, when it falls before 08:00. `lightAt` is the HH:MM the resource must be lit at, whichever way the push leaves.
 */
function ignitionPushAt(session, { heatUpMinutes, ignitionLeadMinutes }, reminderTime) {
  const heatUp = Number(heatUpMinutes) || 0;
  const startAt = absoluteMinutes(session.date, session.start);
  if (startAt == null || heatUp <= 0) return null;
  const lead = ignitionLeadMinutes == null ? heatUp : Number(ignitionLeadMinutes) || 0; // resource-advised-ignition rule 2
  const at = startAt - lead;
  const minuteOfDay = ((at % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const date = new Date(at * 60000).toISOString().slice(0, 10);
  const lightAt = toHhmm(minuteOfDay);
  if (minuteOfDay >= DAY_START_MINUTES) return { date, time: lightAt, lightAt };
  return { date: shiftDate(date, -1), time: reminderTime, lightAt };
}

module.exports = {
  ignitionMoment, stillHot, ignitionPushAt, toMinutes, toHhmm, shiftDate, absoluteMinutes, DAY_START_MINUTES,
};
