/**
 * Shared fixtures for the Neat suites (scan / worker / controller) — a non-test module so no suite
 * imports (and therefore re-runs) another suite. specs/plugins/neat-cancellation-insurance-subscription.md.
 *
 * The schema is the minimal slice the scan queries + the engine replay
 * (utils/reservationEngineInput.js) touch, in the house partial-DDL style.
 */

const { testDb, insertRow, settings, property, client, option } = require('../../../tests/testDb');

const INSURANCE_OPTION_ID = 10;

// One required number field mapped to the nights — the smallest valid contract + mapping pair.
const CONTRACT_FIELDS = [{ id: 'f-nights', title: 'Nuits', name: 'nights', type: 'number', required: true, options: [] }];
const MAPPING = { 'f-nights': { source: 'nights' } };

function freshNeatDb() {
  const db = testDb({ plugins: ['neat'] });
  settings(db, { vatRate: 10 });
  property(db, {
    id: 1, name: 'Aventura Lodge', depositPercent: 30, balanceDaysBefore: 7, defaultCheckIn: '16:00', defaultCheckOut: '10:00',
    basePriceIncludedGuests: 0, extraGuestPrice: 0, extraGuestPriceUnit: 'per_stay',
  });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, dateRanges: '[{"startDate":"2020-01-01","endDate":"2099-12-31"}]' });
  option(db, { id: INSURANCE_OPTION_ID, title: 'Assurance annulation', priceType: 'per_night', price: 3, isCancellationInsurance: 1 });
  option(db, { id: 20, title: 'Ménage', priceType: 'per_stay', price: 80 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: INSURANCE_OPTION_ID });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 20 });
  client(db, { id: 1, firstName: 'Jeanne', lastName: 'Durand', email: 'jeanne@x.fr', phone: '0601020304' });
  return db;
}

// A settingsModel double whose neatConfig is fully valid for BOTH subscription and pricing.
function fakeNeatSettings(overrides = {}) {
  return {
    neatConfig: () => ({
      environment: 'staging', clientId: 'id', clientSecret: 'secret',
      storeId: '', salesChannelId: 'ch-1', salesChannelLabel: 'Site', contractId: 'c-1', contractLabel: 'Assurance',
      paymentMethodId: 'pm-1', paymentMethodKind: 'Cash', paymentMethodLabel: 'Facturation établissement',
      fieldMappingJson: JSON.stringify(MAPPING),
      contractFieldsJson: JSON.stringify(CONTRACT_FIELDS),
      marginPercent: 30,
      ...overrides,
    }),
    upsert: () => {},
  };
}

/**
 * Inserts a reservation (+ its insurance line unless `insured: false`). Defaults: direct, future
 * stay, deposit paid — i.e. eligible for the scan (spec rule 7).
 */
function insertReservation(db, {
  kind = 'reservation', platform = 'direct', startDate = '2027-07-01', endDate = '2027-07-04',
  depositPaid = 1, depositDisabled = 0, balancePaid = 0, insured = true, insuranceOffered = 0, clientId = 1,
} = {}) {
  // adults and the check-in/out times: what the old hand-built table defaulted (the real defaults differ).
  const id = insertRow(db, 'reservations', {
    kind, propertyId: 1, clientId, startDate, endDate, platform, depositPaid, depositDisabled, balancePaid,
    adults: 2, checkInTime: '16:00', checkOutTime: '10:00',
  });
  if (insured) {
    insertRow(db, 'reservation_options', {
      reservationId: id, optionId: INSURANCE_OPTION_ID, quantity: 1, unitPrice: 3, billedUnits: 3, priceType: 'per_night',
      totalPrice: insuranceOffered ? 0 : 9, offered: insuranceOffered,
    });
  }
  return id;
}

// A scripted Neat client factory for the worker: overrides pick the behaviour per method.
function fakeNeatClientFactory({
  existing = null, priceAmount = 17.5, subscribeId = 'sub-1', failWith = null,
} = {}) {
  const calls = { getByExternalId: [], price: [], subscribe: [], voidSubscription: [] };
  const factory = () => ({
    async getByExternalId(contractId, externalId) {
      calls.getByExternalId.push({ contractId, externalId });
      if (failWith) throw failWith;
      return existing;
    },
    async price(contractId, payload) {
      calls.price.push({ contractId, payload });
      if (failWith) throw failWith;
      return { amount: priceAmount };
    },
    async subscribe(contractId, dto) {
      calls.subscribe.push({ contractId, dto });
      if (failWith) throw failWith;
      return { id: subscribeId };
    },
    async voidSubscription(id) {
      calls.voidSubscription.push({ id });
      if (failWith) throw failWith;
      return { id };
    },
  });
  factory.calls = calls;
  return factory;
}

function fakePushService() {
  const sent = [];
  return { sent, sendToPref: async (prefKey, payload) => { sent.push({ prefKey, payload }); return { sent: 1 }; } };
}

const silentLogger = { log: () => {}, warn: () => {}, error: () => {} };

module.exports = {
  INSURANCE_OPTION_ID, CONTRACT_FIELDS, MAPPING,
  freshNeatDb, fakeNeatSettings, insertReservation, fakeNeatClientFactory, fakePushService, silentLogger,
};
