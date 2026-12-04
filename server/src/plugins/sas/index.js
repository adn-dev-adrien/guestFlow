/**
 * Arrivée et départ guidés (SAS) — module per specs/plugins/plugins-phase-2-hosts.md §3.C.
 *
 * The plugin owns the SAS routes, the controller that reads and orchestrates, and the « Facturables »
 * prices. The commit itself — payments at the door, complement lines, caution, settlement — stays in
 * the core (`reservationsModel.commitArrivalSas` / `commitDepartureSas`), called through the SDK.
 *
 * Rule 14: no `ctx.data` on purpose. Everything the SAS records is part of the stays, and the
 * « Facturables » prices are used again on reinstall, so there is nothing to erase.
 */

const id = 'sas';

function register(ctx) {
  // specs/plugins/plugins-phase-p-productisation.md rule 16 — « Contrôle de l'extincteur ».
  require('./settings').bind(ctx);

  // Resolved on the first request: the controllers bind core models when they load, and plugins
  // register while the core is still booting.
  const controller = (name) => (req, res) => require('./controller')[name](req, res);
  const billables = (name) => (req, res) => require('./billablesController')[name](req, res);

  ctx.route('get', '/api/reservations/:id/sas', controller('getSas'));
  // specs/sas/sas-arrival-total-server-side.md rule 3 — the recap of a draft, written nowhere.
  ctx.route('post', '/api/reservations/:id/sas/arrival/preview', controller('previewArrival'));
  ctx.route('post', '/api/reservations/:id/sas/arrival', controller('commitArrival'));
  // specs/sas/sas-departure-recap-server-side.md rule 3 — same for the check-out.
  ctx.route('post', '/api/reservations/:id/sas/departure/preview', controller('previewDeparture'));
  ctx.route('post', '/api/reservations/:id/sas/departure', controller('commitDeparture'));

  // The reception role runs the check-in and check-out (specs/sas/reception-role-checkin-only.md §3.6
  // rule 11). The controller still refuses a SAS outside its day (specs/sas/reception-sas-today-only.md).
  // The previews are door money, like the read (specs/sas/sas-arrival-total-server-side.md rule 23,
  // specs/sas/sas-departure-recap-server-side.md rule 21).
  ctx.reception([
    { method: 'GET', re: /^\/reservations\/\d+\/sas$/ },
    { method: 'POST', re: /^\/reservations\/\d+\/sas\/arrival$/ },
    { method: 'POST', re: /^\/reservations\/\d+\/sas\/departure$/ },
    { method: 'POST', re: /^\/reservations\/\d+\/sas\/arrival\/preview$/ },
    { method: 'POST', re: /^\/reservations\/\d+\/sas\/departure\/preview$/ },
    // Rule 38 — the home's « En attente »: the reception sees and settles the caution lines only (the handlers hold the line).
    { method: 'GET', re: /^\/sas\/pending$/ },
    { method: 'POST', re: /^\/reservations\/\d+\/pending\/settle$/ },
  ]);

  // specs/sas/arrival-sas-rework.md rule 38 — « En attente » on the home: the stays with a pending caution or complement, and the actions that settle them.
  const pending = (name) => (req, res) => require('./pendingController')[name](req, res);
  ctx.route('get', '/api/sas/pending', pending('list'));
  ctx.route('post', '/api/reservations/:id/pending/settle', pending('settle'));
  ctx.attention({ key: 'arrival-pending', rank: 33, handler: pending('list'), summarize: (payload) => require('./pendingController').summarize(payload) });

  // Gap 3 — the « Facturables au SAS » prices answer only while the plugin is live.
  ctx.route('get', '/api/settings/linen-items', billables('getLinenItems'));
  ctx.route('put', '/api/settings/linen-items', billables('updateLinenItems'));
  ctx.route('get', '/api/settings/repair-amounts', billables('getRepairAmounts'));
  ctx.route('put', '/api/settings/repair-amounts', billables('updateRepairAmounts'));
}

module.exports = { id, register };
