// specs/payments/quote-full-or-installments.md rules 1-4 — the general « Acompte » switch of the establishment: precedence in the pricing engine
// (below a sold schedule and a paid acompte, above the override and the last-minute rule), the paiement intégral due when the dates are taken,
// and the readers that must agree (public payment mode, devis schedule read, acompte refusal). No DB for the engine; one in-memory schema for the readers.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { planSchedule } = require('../domains/pricing/utils/pricing/schedule');
const { isGeneralDepositOff, areQuoteInstallmentsEnabled } = require('../domains/settings/utils/directPaymentPolicy');
const { resolvePublicPaymentMode } = require('../domains/payments/utils/publicPaymentMode');
const { shimReadViews } = require('./readViewsFixture');

const DATES = { booking: '2027-01-04', start: '2027-04-10', end: '2027-04-14' }; // date-literal-ok: pure date arithmetic, nothing compares with today
const DIRECT = { platformSale: false, ownChannel: true, namedChannel: false };
const NAMED = { platformSale: false, ownChannel: true, namedChannel: true };

function input(patch = {}) {
  const base = {
    totals: {
      finalPrice: 1000, totalStayPrice: 1040, touristTaxTotal: 40, touristTaxAddedGuestsAmount: 0, touristTaxInComplement: false,
      isTouristTaxCollectedOnArrival: false, forcedItemsTotal: 0, complementForcedItemsTotal: 0, platformGrossPin: null,
    },
    policy: {
      settings: { depositPercent: 30, depositEnabled: 1, depositDueDays: 7, balanceDaysBefore: 30, directDepositEnabled: 0 },
      channel: DIRECT,
      platform: 'direct',
      platformTakesDeposit: false,
      quoteKind: 'reservation',
      devisPromise: null,
      validUntil: null,
      bookingDate: DATES.booking,
      startDate: DATES.start,
      endDate: DATES.end,
      bookingId: 0,
      depositDisabled: false,
      existingBalanceDueDate: null,
      // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
      today: '2027-01-04',
    },
    planLines: {
      midStayExtras: { lines: [], byKey: {} }, midStayTotal: 0, midStayUnforced: 0, midStaySettledTotal: 0,
      midStayRemainingTotal: 0, midStaySettledNotes: [], endOfStaySasAmount: 0, endOfStaySasAmountAuto: null,
    },
    overrides: { depositAmountOverride: null, complementAmountOverride: null },
    receipts: {
      depositPaid: 0, balancePaid: 0, complementPaid: 0, depositAmount: null, balanceAmount: 0, complementAmount: 0,
      existingDepositDueDate: null, paidSoldeCaptured: false, endOfStayComplementSettled: false,
    },
    ledger: { splitReceived: null, installmentPlan: null },
  };
  const merged = {};
  for (const key of Object.keys(base)) merged[key] = { ...base[key], ...(patch[key] || {}) };
  if (patch.settings) merged.policy.settings = { ...base.policy.settings, ...patch.settings };
  return merged;
}

test('rule 3 — general acompte off: no acompte even where the logement asks one, the whole pre-arrival amount is one payment', () => {
  const plan = planSchedule(input());
  assert.equal(plan.resolvedDepositAmount, 0);
  assert.equal(plan.resolvedBalanceAmount, 1040);
  assert.equal(plan.depositDueDate, null);
});

test('rule 3 — general acompte on: the logement\'s own switch and percentage apply as before', () => {
  const on = planSchedule(input({ settings: { directDepositEnabled: 1 } }));
  assert.equal(on.resolvedDepositAmount, 300);
  assert.equal(on.resolvedBalanceAmount, 740);
  const off = planSchedule(input({ settings: { directDepositEnabled: 1, depositEnabled: 0 } }));
  assert.equal(off.resolvedDepositAmount, 0);
});

test('rule 3 — it outranks the manual override and the last-minute rule', () => {
  const plan = planSchedule(input({ overrides: { depositAmountOverride: 500 } }));
  assert.equal(plan.resolvedDepositAmount, 0);
  assert.equal(plan.resolvedBalanceAmount, 1040);
});

test('rule 3 — a paid acompte is history: the stored split stays whatever the switch says', () => {
  const plan = planSchedule(input({ receipts: { depositPaid: 1, depositAmount: 300 } }));
  assert.equal(plan.resolvedDepositAmount, 300);
  assert.equal(plan.resolvedBalanceAmount, 740);
});

test('rule 3 — a stored schedule already sold on a named channel is never moved', () => {
  const plan = planSchedule(input({
    policy: { channel: NAMED, bookingId: 22300 },
    receipts: { depositAmount: 300 },
  }));
  assert.equal(plan.resolvedDepositAmount, 300, 'the acompte it was sold with stays');
});

test('rule 4 — a new stay owes its paiement intégral on the booking day, no longer at J-30', () => {
  const plan = planSchedule(input());
  assert.equal(plan.balanceDueDate, DATES.booking);
  const switchedOn = planSchedule(input({ settings: { directDepositEnabled: 1, depositEnabled: 0 } }));
  assert.equal(switchedOn.balanceDueDate, '2027-03-11', 'with the general acompte on, the solde rule is untouched'); // date-literal-ok
});

test('rule 4 — a stay already sold keeps the due date it was stored with', () => {
  const plan = planSchedule(input({ policy: { bookingId: 22300, existingBalanceDueDate: '2027-03-11' } })); // date-literal-ok
  assert.equal(plan.balanceDueDate, '2027-03-11'); // date-literal-ok
});

test('rule 4 — a devis owes it on its validity date, never before today', () => {
  const open = planSchedule(input({ policy: { quoteKind: 'devis', validUntil: '2027-01-20', today: '2027-01-10' } })); // date-literal-ok
  assert.equal(open.balanceDueDate, '2027-01-20'); // date-literal-ok
  const expired = planSchedule(input({ policy: { quoteKind: 'devis', validUntil: '2027-01-05', today: '2027-01-10' } })); // date-literal-ok
  assert.equal(expired.balanceDueDate, '2027-01-10', 'an expired devis is due today'); // date-literal-ok
});

test('rule 4 — an installment plan keeps its own dates: the solde is 0 and carries none', () => {
  const plan = planSchedule(input({ ledger: { installmentPlan: { scheduled: 1040, paid: 0 } } }));
  assert.equal(plan.resolvedBalanceAmount, 0);
  assert.equal(plan.balanceDueDate, null);
});

function settingsDb(row) {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec('CREATE TABLE app_settings (id INTEGER PRIMARY KEY, directDepositEnabled INTEGER, quoteInstallmentsEnabled INTEGER)');
  if (row) db.prepare('INSERT INTO app_settings (id, directDepositEnabled, quoteInstallmentsEnabled) VALUES (1, ?, ?)').run(row[0], row[1]);
  return db;
}

test('rule 1 — the policy readers: a stored 0 is off, a stored 1 or a schema without the column is on', () => {
  assert.equal(isGeneralDepositOff(settingsDb([0, 0])), true);
  assert.equal(isGeneralDepositOff(settingsDb([1, 0])), false);
  assert.equal(isGeneralDepositOff(new Database(':memory:')), false, 'no table: the engine\'s default, acompte on');
  assert.equal(areQuoteInstallmentsEnabled(settingsDb([0, 1])), true);
  assert.equal(areQuoteInstallmentsEnabled(settingsDb([1, 0])), false);
  assert.equal(areQuoteInstallmentsEnabled(new Database(':memory:')), false);
});

test('rule 3 — the website charges the whole stay while the general acompte is off, whatever the logement says', () => {
  const db = settingsDb([0, 0]);
  db.exec('CREATE TABLE properties (id INTEGER PRIMARY KEY, depositEnabled INTEGER)');
  db.prepare('INSERT INTO properties (id, depositEnabled) VALUES (1, 1)').run();
  assert.equal(resolvePublicPaymentMode(db, 1, 30000), 'full');
  db.prepare('UPDATE app_settings SET directDepositEnabled = 1').run();
  assert.equal(resolvePublicPaymentMode(db, 1, 30000), 'deposit');
});
