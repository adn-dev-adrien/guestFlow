/**
 * Arrival / departure push pass (specs/guest-app/pwa-push-notifications.md §3.3 + §3.4).
 *
 * Pure + injectable so it can be unit-tested without timers. For the current local day it finds the
 * reservations whose check-in (resp. check-out) time has been reached and that haven't been push-notified
 * yet, sends one push per event (to users with the matching pref ON), and stamps the reservation so it
 * fires once.
 *
 * The send / stamp / `firstRun` / per-event isolation is the shared `scheduledPushPass` (rule 12: the first pass
 * after boot stamps without sending); this file only says which reservations are due and what the push reads.
 */

const { localIsoDate, localHourMinute } = require('../../../shared/localDate');
const { runScheduledPushPass } = require('./scheduledPushPass');

// specs/plugins/plugins-phase-2-hosts.md rule 12 (gap 6) — the push opens the SAS only while the plugin is
// live; otherwise it opens the reservation's page.
const defaultIsSasLive = () => require('../../settings/ports/pluginHost').registry.isLive('sas');

function pushUrl(mode, reservationId, isSasLive) {
  const id = Number(reservationId);
  return isSasLive() ? `/planning?sas=${mode}&reservationId=${id}` : `/reservations/${id}`;
}

function clientName(r) {
  return `${String(r.firstName || '').trim()} ${String(r.lastName || '').trim()}`.trim();
}

async function runArrivalDeparturePush({
  reservationsModel, pushService, now = new Date(), firstRun = false, logger = console, isSasLive = defaultIsSasLive,
} = {}) {
  const today = localIsoDate(now);
  const nowHHMM = localHourMinute(now);

  const event = ({ mode, pref, title, r, stamp }) => ({
    pref,
    label: `${mode} ${r && r.id}`,
    payload: {
      title,
      body: `${clientName(r)}${r.propertyName ? ` · ${r.propertyName}` : ''}`.trim(),
      url: pushUrl(mode, r.id, isSasLive),
    },
    stamp: () => stamp(r.id, today),
  });

  const arrivals = (reservationsModel.dueArrivals(today, nowHHMM) || []).map((r) => event({
    mode: 'arrival', pref: 'arrivals', title: `Arrivée ${r.checkInTime}`, r, stamp: (id, day) => reservationsModel.stampArrivalNotified(id, day),
  }));
  const departures = (reservationsModel.dueDepartures(today, nowHHMM) || []).map((r) => event({
    mode: 'departure', pref: 'departures', title: `Départ ${r.checkOutTime}`, r, stamp: (id, day) => reservationsModel.stampDepartureNotified(id, day),
  }));

  const { sent, stamped } = await runScheduledPushPass({
    pushService, events: [...arrivals, ...departures], firstRun, logger, logPrefix: '[arrivalDeparturePush]',
  });
  return { sent, stamped, firstRun };
}

module.exports = { runArrivalDeparturePush };
