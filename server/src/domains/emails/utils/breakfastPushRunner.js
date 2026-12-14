/**
 * Breakfast push pass (specs/sas/sas-breakfast-bread-and-push.md rules 7-9).
 *
 * Pure + injectable, mirroring `arrivalDeparturePushRunner`. For the current local day it takes
 * the breakfast planning items (breakfastModel.breakfastByDate), finds the ones whose
 * `serving time − lead` has been reached and that haven't been notified today, sends one push per
 * reservation (pref `breakfast`) and stamps `breakfastNotifiedDate` so it fires once per day.
 *
 * The send / stamp / `firstRun` (first pass after boot stamps without sending) / per-event isolation is the shared
 * `scheduledPushPass`; this file only says which breakfasts are due and what the push reads.
 */

const { localIsoDate, localHourMinute } = require('../../../shared/localDate');
const { runScheduledPushPass } = require('./scheduledPushPass');

// '09:00' − 30 → '08:30'; clamped at '00:00' (no previous-day sends). Invalid time → null.
function subtractMinutes(time, minutes) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(time || ''));
  if (!m) return null;
  const total = Math.max(0, Number(m[1]) * 60 + Number(m[2]) - (Number(minutes) || 0));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

async function runBreakfastPush({ breakfastModel, reservationsModel, pushService, now = new Date(), firstRun = false, logger = console } = {}) {
  const today = localIsoDate(now);
  const nowHHMM = localHourMinute(now);
  const lead = breakfastModel.notifyLeadMinutes();

  const day = breakfastModel.breakfastByDate({ from: today, to: today })[today];
  const events = ((day && day.items) || []).filter((item) => {
    if (item.notifiedDate === today) return false;
    const sendAt = subtractMinutes(item.breakfastTime, lead);
    return Boolean(sendAt) && sendAt <= nowHHMM;
  }).map((item) => ({
    pref: 'breakfast',
    label: item && item.reservationId,
    payload: {
      title: `Petit déjeuner ${item.breakfastTime}`,
      body: `${item.clientName}${item.propertyName ? ` · ${item.propertyName}` : ''} — ${item.persons} petit${item.persons > 1 ? 's' : ''} déjeuner${item.persons > 1 ? 's' : ''}`,
      url: `/planning?breakfast=${Number(item.reservationId)}&date=${today}`,
      tag: `guestflow-breakfast-${Number(item.reservationId)}-${today}`,
    },
    stamp: () => reservationsModel.stampBreakfastNotified(item.reservationId, today),
  }));

  const { sent, stamped } = await runScheduledPushPass({ pushService, events, firstRun, logger, logPrefix: '[breakfastPush]' });
  return { sent, stamped, firstRun, lead };
}

module.exports = { runBreakfastPush, subtractMinutes };
