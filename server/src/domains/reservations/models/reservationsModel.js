/**
 * Reservations model — the sole DB access layer for the reservations domain
 * (reservations + reservation_options / reservation_custom_options / reservation_resources /
 * reservation_nights / reservation_history), plus the availability/capacity queries.
 *
 * Factory `create(db)` (+ a default bound to the production database), mirroring settingsModel.
 * SQL is moved verbatim from the former routes/reservations.js to preserve behavior exactly.
 *
 * Façade (specs/tech/architecture-boundaries.md rule 9): the model is assembled from the parts in
 * this folder — the helper builders first (each adds its helpers to `ctx`), then the concern files,
 * each returning its methods. The names exposed are exactly the `reservationsModel` entry of
 * `server/src/plugins/sdk/coreModules.json`.
 */

const paymentsPort = require('../ports/payments');
const db = require('../../../database');
const { deriveCommissionAmount, arrivalComplementDetailFromReservation, resolveEffectiveCaution } = require('./reservationsModelShared');

const HELPER_BUILDERS = [
  require('./reservationsModelContext'),
  require('./reservationsModelPersisters'),
  require('./reservationsModelOfferedExtras'),
  require('./reservationsModelSasLines'),
];

const CONCERN_BUILDERS = [
  require('./reservationsListsModel'),
  require('./reservationsDetailsModel'),
  require('./reservationsAvailabilityModel'),
  require('./reservationsSaveModel'),
  require('./reservationsSettlementModel'),
  require('./reservationsSasOffersModel'),
  require('./reservationsSasPlanModel'),
  require('./reservationsSasCommitModel'),
  require('./reservationsExtrasModel'),
];

function createReservationsModel(database, { arrivalComplementEngine = null } = {}) {
  const ctx = { database, arrivalComplementEngine, model: {} };
  for (const { build } of HELPER_BUILDERS) Object.assign(ctx, build(ctx));
  const { model } = ctx;
  for (const { build } of CONCERN_BUILDERS) Object.assign(model, build(ctx));

  // specs/payments/mixed-method-payments.md — a settlement never outlives the payment it described: every write that
  // can take a payment back (a bucket released, a group undone or dissolved, a note cancelled, a SAS
  // re-committed, the fiche saved) drops the settlements whose target is no longer paid and refreshes the
  // stay's split aggregates.
  const settlements = paymentsPort.paymentSettlementsModel.buildModel(database);
  for (const name of ['releaseStayBucket', 'releaseEndOfStayBucket', 'releaseComplementBucket', 'releaseArrivalPaymentGroup',
    'settleArrivalBuckets', 'cancelMidStayNote', 'commitArrivalSas', 'commitDepartureSas', 'updateReservation']) {
    const original = model[name];
    if (typeof original !== 'function') continue;
    model[name] = function keepingSettlementsInStep(...args) {
      const out = original.apply(this, args);
      settlements.sync(args[0]);
      return out;
    };
  }

  return model;
}

// Rule 90.1 — the arrival complement the engine gives a stored stay, before the operator's adjustment (the writer re-applies it): the stay
// priced exactly as its fiche's save prices it (`quoteStoredReservation`), without the save's judgement of the stay's shape — a stay sold
// under a minimum it no longer meets still checks in.
function engineArrivalComplement(reservationId) {
  const { quoteStoredReservation } = require('../utils/storedReservationQuote');
  const quote = quoteStoredReservation(db, defaultModel.getRow(Number(reservationId)));
  if (!quote || quote.error) {
    throw Object.assign(new Error((quote && quote.error) || 'Complément d’arrivée non calculable.'), { status: 409, code: 'ARRIVAL_COMPLEMENT_UNPRICED' });
  }
  return Number(quote.complementAmountAuto || 0);
}

const defaultModel = createReservationsModel(db, { arrivalComplementEngine: engineArrivalComplement });
defaultModel.create = createReservationsModel;
defaultModel.__test = { deriveCommissionAmount, arrivalComplementDetailFromReservation, resolveEffectiveCaution };

module.exports = defaultModel;
