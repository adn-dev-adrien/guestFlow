/**
 * Calendar — what the finance calls of the calendar domain (above it): the platforms' settings.
 *
 *   getPayoutDueDaysIn(db, platform)
 *       `calendar/models/platformsModel.js`, on the given database: a platform's payout delay
 *   getTouristTaxCollection(platform) / findForStay(platform)
 *       `calendar/models/platformsModel.js`: who collects the tourist tax of a platform, and the platform row of a stay
 *   listClosures(db) / listPaceCancellations(db, propertyId) / listPaceCancellationDays(db, propertyId) / prepareIcalLabelOfKey(db) / platformCollectsSql()
 *       `calendar/models/financeCalendarReadsModel.js`: the reads of the calendar tables the finance makes (specs/tech/owner-read-views.md, rule 6)
 * `db/bootstrap.js` (a composition root) wires it, lazily: nothing of the domain above is loaded until a function is called, and an
 * unwired port throws `FINANCE_CALENDAR_PORT_UNWIRED`. Each function is a thin delegation with the arguments and the return value of the function it names.
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('FINANCE_CALENDAR_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  getPayoutDueDaysIn: (...args) => wired().getPayoutDueDaysIn(...args),
  getTouristTaxCollection: (...args) => wired().getTouristTaxCollection(...args),
  findForStay: (...args) => wired().findForStay(...args),
  listClosures: (...args) => wired().listClosures(...args),
  listPaceCancellations: (...args) => wired().listPaceCancellations(...args),
  listPaceCancellationDays: (...args) => wired().listPaceCancellationDays(...args),
  prepareIcalLabelOfKey: (...args) => wired().prepareIcalLabelOfKey(...args),
  platformCollectsSql: (...args) => wired().platformCollectsSql(...args),
};
