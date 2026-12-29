/**
 * Shared fixtures for the Meetch suites — a non-test module so no suite imports (and therefore re-runs) another
 * suite. specs/plugins/meetch-cancellation-insurance.md.
 *
 * The schema is the minimal slice the scan queries + the engine replay
 * (utils/reservationEngineInput.js) touch, in the house partial-DDL style.
 */

const { testDb, insertRow, settings, property, client, option } = require('../../../tests/testDb');

const INSURANCE_OPTION_ID = 10;

function freshMeetchDb(db = testDb({ plugins: ['meetch'] })) {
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
  client(db, { id: 1, firstName: 'Jeanne', lastName: 'Durand', email: 'jeanne@x.fr', phone: '0601020304', emailLanguage: 'fr' });
  return db;
}

// A settings store double whose config() is fully valid for BOTH subscription and pricing.
function fakeMeetchSettings(overrides = {}) {
  return {
    config: () => ({
      environment: 'preprod', apiKey: 'key', productionApiBase: '', productId: 'prod_1', productLabel: 'Premium',
      ratePercent: 5, rateTaxes: 0, rateCheckedAt: '2026-12-18T10:00:00.000Z', commissionPercent: 30, // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
      documentsUrl: 'https://meetch.example/notice.pdf',
      ...overrides,
    }),
    upsert: () => {},
  };
}

/**
 * Inserts a reservation (+ its insurance line unless `insured: false`). Defaults: direct, future
 * stay, deposit paid — i.e. qualifying for the scan (rule 14).
 */
function insertReservation(db, {
  kind = 'reservation', platform = 'direct', startDate = '2027-07-01', endDate = '2027-07-04', // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  depositPaid = 1, depositDisabled = 0, balancePaid = 0, insured = true, insuranceOffered = 0, clientId = 1,
} = {}) {
  // adults and the check-in/out times: what the old hand-built table defaulted (the real defaults differ).
  const id = insertRow(db, 'reservations', {
    kind, propertyId: 1, clientId, startDate, endDate, platform, depositPaid, depositDisabled, balancePaid,
    adults: 2, checkInTime: '16:00', checkOutTime: '10:00',
    // Money « engaged » here is cash: it is in hand as soon as it is received (rule 38). A test of the bank reading sets its own marks.
    depositAmount: depositPaid ? 100 : 0, depositPaidCash: depositPaid, balanceAmount: balancePaid ? 200 : 0, balancePaidCash: balancePaid,
  });
  if (insured) {
    insertRow(db, 'reservation_options', {
      reservationId: id, optionId: INSURANCE_OPTION_ID, quantity: 1, unitPrice: 3, billedUnits: 3, priceType: 'per_night',
      totalPrice: insuranceOffered ? 0 : 9, offered: insuranceOffered,
    });
  }
  return id;
}

// A scripted Meetch client factory: overrides pick the behaviour per method.
function fakeMeetchClientFactory({
  premium = 50, reference = 'MT123456', existing = null, createError = null, failWith = null, updateError = null,
} = {}) {
  const calls = { computePricing: [], createSubscription: [], findByOrderReference: [], updateSubscription: [], cancelSubscription: [], sendRefundableAmount: [] };
  const factory = () => ({
    async computePricing(productId, amount) {
      calls.computePricing.push({ productId, amount });
      if (failWith) throw failWith;
      return { price: premium, taxes: 0 };
    },
    async createSubscription(body) {
      calls.createSubscription.push(body);
      if (createError) throw createError;
      return { reference };
    },
    async findByOrderReference(ref) {
      calls.findByOrderReference.push(ref);
      return existing;
    },
    async updateSubscription(ref, body) {
      calls.updateSubscription.push({ ref, body });
      if (updateError) throw updateError;
      return { reference: ref };
    },
    async sendRefundableAmount(ref, body) {
      calls.sendRefundableAmount.push({ ref, body });
      if (failWith) throw failWith;
      return { reference: ref };
    },
    async cancelSubscription(ref) {
      calls.cancelSubscription.push(ref);
      if (failWith) throw failWith;
      return { reference: ref };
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
  INSURANCE_OPTION_ID,
  freshMeetchDb, fakeMeetchSettings, insertReservation, fakeMeetchClientFactory, fakePushService, silentLogger,
};
