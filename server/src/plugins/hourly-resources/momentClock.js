/**
 * The clock of the options priced by moment (specs/options/option-day-evening-prices.md rule 3): where the evening and the weekend start is
 * the evening switch and the weekend window of an hourly resource — the bath's own. Declared to the core as `ctx.momentClock`.
 *
 * `momentOf({ resourceId, date, time })` → `{ band, period }`; `resourceId` null reads the only hourly resource, null when there are several or none.
 */
const { periodOf, windowOf, normalizeWindow } = require('./weekendWindow');

const toMinutes = (clock) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(clock || '').trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/**
 * The moment of a session that starts at `time` on `date` on a resource row: the band of its start (the evening switch) and the period of its weekend window.
 * A stored session passes the window it was sold with (rule 5: a moved window does not re-price a sold session); otherwise the resource's own.
 */
function momentOfSession(resource, { date, time, weekendWindow = null }) {
  const evening = toMinutes(resource.hourlyEveningStart);
  const at = toMinutes(time);
  if (at === null) return null;
  const window = weekendWindow ? normalizeWindow(weekendWindow) : null;
  // The session's own band rule (`sessionModesOf`): an evening only when the switch falls strictly inside the opening hours, so an option never reads a band its session does not.
  const open = toMinutes(resource.openTime || '00:00');
  const close = toMinutes(resource.closeTime || '23:59');
  const hasEvening = evening !== null && evening > open && evening < close;
  return { band: hasEvening && at >= evening ? 'evening' : 'day', period: periodOf(date, at, window || windowOf(resource)) };
}

function createMomentClock(dbOf) {
  function resourceOf(resourceId) {
    if (resourceId != null) return dbOf().prepare("SELECT * FROM read_resources WHERE id = ? AND priceType = 'per_hour'").get(Number(resourceId)) || null;
    const all = dbOf().prepare("SELECT * FROM read_resources WHERE priceType = 'per_hour' ORDER BY id").all();
    return all.length === 1 ? all[0] : null;
  }
  return {
    momentOf({ resourceId = null, date, time }) {
      const resource = resourceOf(resourceId);
      if (!resource) return null;
      return momentOfSession(resource, { date, time });
    },
  };
}

module.exports = { createMomentClock, momentOfSession };
