/**
 * The repairs that run at every boot, whatever the release (specs/tech/architecture-boundaries.md rule 15: the behaviour of the
 * boot is unchanged by the split). Each is idempotent, cheap when nothing is wrong, and writes only the rows that are wrong;
 * none carries a marker. They are not pruned with the migrations of a release.
 *
 * - the two Qonto column names of `payment_links` kept in step (a row an older release wrote after a rollback);
 * - the tourist-tax stamps of a stay already paid and still unstamped (a platform changed afterwards is not seen by the triggers);
 * - the inert-support-account trigger, dropped and created again;
 * - the shared iCal placeholder clients, split so that a guest written onto one fiche never lands on the others.
 *
 * The stay-level payment allocations are the third every-boot repair; they need the models, so `index.js` runs them once the
 * application is up (`domains/payments/utils/paymentAllocationsSync.js`).
 */

function run(db) {
  require('../../domains/payments/models/legacyQontoColumnsModel').reconcileLegacyQontoColumns(db);
  require('../../domains/reservations/models/touristTaxSnapshotRepairModel').catchUpTouristTaxSnapshots(db);
  require('../../domains/settings/models/supportAccountTriggerModel').recreateSupportAccountInertTrigger(db);
  try {
    const split = require('../../domains/calendar/models/icalPlaceholderClientsMigration').splitSharedIcalPlaceholderClients(db);
    if (split.movedReservations > 0 || split.renamedClients > 0) {
      console.log(`[ical-clients] ${split.movedReservations} séjour(s) iCal détaché(s) de ${split.splitClients} client(s) partagé(s), ${split.renamedClients} client(s) renommé(s).`);
    }
  } catch (err) {
    console.warn('[ical-clients] séparation des clients iCal partagés impossible :', err.message);
  }
}

module.exports = { run };
