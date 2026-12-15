const { isControllerPart, forgetControllerParts } = require('./reservationsControllerParts');
const test = require('node:test');
const assert = require('node:assert/strict');

// Regression guard for the « Caisse interne » button doing nothing (2026-06-15): the controller's
// updatePayment used resolveComplementPayment but the import was missing, so any PATCH carrying
// complementPaidCash / endOfStayComplementPaidCash threw `ReferenceError: resolveComplementPayment
// is not defined` → HTTP 500 → the client never toggled the button. These tests call updatePayment
// directly and assert it returns 200 + persists paid+cash. Crucially, the real utils/complementPayment
// is NOT mocked here, so the test fails again the moment the import is dropped.

const Module = require('module');

function withMocks(modules, fn) {
  const origRequire = Module.prototype.require;
  Module.prototype.require = function patched(id) {
    if (!isControllerPart(this.filename)) return origRequire.call(this, id);
    if (Object.prototype.hasOwnProperty.call(modules, id)) return modules[id];
    return origRequire.call(this, id);
  };
  try { return fn(); } finally { Module.prototype.require = origRequire; }
}

function fakeRes() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

// `prev` = the reservation's stored complement state before the PATCH (drives resolveComplementPayment).
function buildController({ captures, prev = {} }) {
  const dbMock = { transaction: (fn) => (...a) => fn(...a), prepare: () => ({ get: () => ({}), run: () => ({ changes: 0 }), all: () => [] }) };
  const reservationsModelMock = new Proxy({}, { get: (_, k) => {
    if (k === 'getBasic') return () => ({ id: 1 });                 // exists → no 404
    // Departed the day before the mocked today: specs/payments/reservation-payment-ledger.md rule 68 (D20) collects the end of
    // stay only after the check-out.
    // date-literal-ok: compared with the mocked getTodayIsoDate only, never with the real clock.
    if (k === 'getRow') return () => ({ endDate: '2026-06-14', complementAmount: 50, endOfStayComplementAmount: 50,
      complementPaid: 0, complementPaidCash: 0, complementPaidDate: null,
      endOfStayComplementPaid: 0, endOfStayComplementPaidCash: 0, endOfStayComplementPaidDate: null, ...prev });
    if (k === 'updatePaymentField') return (sql, ...args) => { captures.calls.push({ sql, args }); };
    return () => null;
  } });

  const controllerModule = '../domains/reservations/controllers/reservationsController';
  return withMocks({
    // utils/complementPayment is deliberately NOT mocked → the real resolveComplementPayment is
    // required, so this test exercises (and guards) the controller's import wiring.
    '../../pricing/utils/pricing': { calculateReservationQuote: () => ({}) },
    '../../pricing/utils/financeValidation': require('../domains/pricing/utils/financeValidation'),
    '../utils/occupancy': { getNightBlocksFromTimes: () => ({}), buildOccupiedDatesFromReservations: () => [] },
    '../utils/reservationHelpers': { computeNextIcalSyncLocked: () => 0, getTodayIsoDate: () => '2026-06-15' },
    '../utils/reservationAudit': { buildAuditSnapshotFromPayload: () => ({}), computeAuditChanges: () => [] },
    '../utils/bedDistribution': { suggestBedDistribution: () => null },
    '../ports/payments': Object.assign(Object.create(require('../domains/reservations/ports/payments')), { captureContribsOnFlip: () => null, clearContribsOnUnflip: () => null }),
    '../../calendar/models/establishmentClosuresModel': new Proxy({}, { get: () => () => null }),
    '../models/reservationsModel': reservationsModelMock,
    '../../settings/models/settingsModel': { read: () => ({}) },
    '../../catalogue/models/propertyOptionDefaultsModel': { listForProperty: () => [] },
    '../../../database': dbMock,
  }, () => {
    forgetControllerParts();
    return require(controllerModule);
  });
}

test('updatePayment — complementPaidCash ON returns 200 (not 500) and persists paid+cash', () => {
  const captures = { calls: [] };
  const controller = buildController({ captures });
  const res = fakeRes();
  controller.updatePayment({ params: { id: '1' }, body: { complementPaidCash: true } }, res);

  assert.equal(res.statusCode, 200, 'no ReferenceError 500 — resolveComplementPayment is imported');
  const call = captures.calls.find((c) => /complementPaidCash/.test(c.sql) && !/endOfStay/.test(c.sql));
  assert.ok(call, 'the arrival-complement update ran');
  // updatePaymentField(sql, paid, date, cash, id)
  assert.equal(call.args[0], 1, 'paid = 1 (« caisse interne » implies paid)');
  assert.equal(call.args[2], 1, 'cash = 1');
});

test('updatePayment — endOfStayComplementPaidCash ON returns 200 and persists paid+cash', () => {
  const captures = { calls: [] };
  const controller = buildController({ captures });
  const res = fakeRes();
  controller.updatePayment({ params: { id: '1' }, body: { endOfStayComplementPaidCash: true } }, res);

  assert.equal(res.statusCode, 200);
  const call = captures.calls.find((c) => /endOfStayComplementPaidCash/.test(c.sql));
  assert.ok(call, 'the end-of-stay-complement update ran');
  assert.equal(call.args[0], 1, 'paid = 1');
  assert.equal(call.args[2], 1, 'cash = 1');
});

test('updatePayment — toggling caisse interne OFF on a paid complement keeps it paid (compta), cash=0', () => {
  const captures = { calls: [] };
  const controller = buildController({ captures, prev: { complementPaid: 1, complementPaidCash: 1, complementPaidDate: '2026-06-01' } });
  const res = fakeRes();
  controller.updatePayment({ params: { id: '1' }, body: { complementPaidCash: false } }, res);

  assert.equal(res.statusCode, 200);
  const call = captures.calls.find((c) => /complementPaidCash/.test(c.sql) && !/endOfStay/.test(c.sql));
  assert.ok(call);
  assert.equal(call.args[0], 1, 'stays paid (compta) after un-flagging cash');
  assert.equal(call.args[2], 0, 'cash cleared');
});

// ── specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 8 ─────────────────────────────────────
// The fiche shows ONE card for ONE collection when the complement was deferred to check-out, so the
// single « payé » / « caisse interne » action must settle BOTH buckets server-side (the client sends
// only the arrival fields). Guards against the card marking half the money collected.

// A complement carries money: specs/payments/reservation-payment-ledger.md rule 32 refuses to mark a 0 € bucket.
const DEFERRED = { complementDeferredToCheckout: 1, endOfStayComplementAmount: 40, complementAmount: 24 };

test('updatePayment — deferred: marking the complement paid also settles the end-of-stay bucket (same date)', () => {
  const captures = { calls: [] };
  const controller = buildController({ captures, prev: DEFERRED });
  // The collection date is in the past of the mocked today (2026-06-15): specs/payments/reservation-payment-ledger.md
  // rule 9 refuses a future one.
  const res = fakeRes();
  controller.updatePayment({ params: { id: '1' }, body: { complementPaid: true, complementPaidDate: '2026-06-03' } }, res);

  assert.equal(res.statusCode, 200);
  const arrival = captures.calls.find((c) => /SET complementPaid/.test(c.sql));
  const endOfStay = captures.calls.find((c) => /SET endOfStayComplementPaid/.test(c.sql));
  assert.ok(arrival, 'the arrival complement was marked');
  assert.ok(endOfStay, 'the end-of-stay complement was marked too');
  assert.equal(endOfStay.args[0], 1, 'paid = 1');
  assert.equal(endOfStay.args[1], '2026-06-03', 'same collection date as the arrival part');
});

test('updatePayment — deferred: « caisse interne » flags both buckets; un-marking clears both', () => {
  let captures = { calls: [] };
  let controller = buildController({ captures, prev: DEFERRED });
  controller.updatePayment({ params: { id: '1' }, body: { complementPaidCash: true } }, fakeRes());
  let endOfStay = captures.calls.find((c) => /SET endOfStayComplementPaid/.test(c.sql));
  assert.ok(endOfStay, 'the end-of-stay bucket follows the caisse-interne choice');
  assert.equal(endOfStay.args[0], 1, 'paid = 1');
  assert.equal(endOfStay.args[2], 1, 'cash = 1');

  captures = { calls: [] };
  // The state the merged mark writes: both buckets settled together, same date, same caisse flag (rule 22, V1 reading).
  controller = buildController({ captures, prev: {
    // date-literal-ok: the controller's today is mocked to 2026-06-15; the un-mark compares no date with today
    ...DEFERRED, complementPaid: 1, complementPaidDate: '2026-08-03', endOfStayComplementPaid: 1, endOfStayComplementPaidDate: '2026-08-03',
  } });
  controller.updatePayment({ params: { id: '1' }, body: { complementPaid: false } }, fakeRes());
  endOfStay = captures.calls.find((c) => /SET endOfStayComplementPaid/.test(c.sql));
  assert.ok(endOfStay, 'un-marking the merged card reverts both buckets');
  assert.equal(endOfStay.args[0], 0);
  assert.equal(endOfStay.args[1], null, 'date cleared');
});

test('updatePayment — deferred with NO end-of-stay amount: only the arrival bucket is touched', () => {
  const captures = { calls: [] };
  const controller = buildController({ captures, prev: { complementDeferredToCheckout: 1, endOfStayComplementAmount: 0, complementAmount: 24 } });
  controller.updatePayment({ params: { id: '1' }, body: { complementPaid: true } }, fakeRes());

  assert.ok(captures.calls.find((c) => /SET complementPaid/.test(c.sql)), 'arrival marked');
  assert.equal(captures.calls.find((c) => /SET endOfStayComplementPaid/.test(c.sql)), undefined,
    'nothing to settle on the end-of-stay side → no write');
});

test('updatePayment — NOT deferred: the two complements stay independent (no cross-marking)', () => {
  const captures = { calls: [] };
  const controller = buildController({ captures, prev: { complementDeferredToCheckout: 0, endOfStayComplementAmount: 40, complementAmount: 24 } });
  controller.updatePayment({ params: { id: '1' }, body: { complementPaid: true } }, fakeRes());

  assert.ok(captures.calls.find((c) => /SET complementPaid/.test(c.sql)), 'arrival marked');
  assert.equal(captures.calls.find((c) => /SET endOfStayComplementPaid/.test(c.sql)), undefined,
    'the end-of-stay complement keeps its own toggle');
});

test('updatePayment — deferred: an explicit end-of-stay field in the SAME payload wins over the mirror', () => {
  // The fiche's non-merged card (or a script) can still address the end-of-stay bucket directly; the
  // mirror must not double-write or fight it.
  const captures = { calls: [] };
  const controller = buildController({ captures, prev: DEFERRED });
  controller.updatePayment({ params: { id: '1' }, body: { complementPaid: true, endOfStayComplementPaid: false } }, fakeRes());

  const endOfStayWrites = captures.calls.filter((c) => /SET endOfStayComplementPaid/.test(c.sql));
  assert.equal(endOfStayWrites.length, 1, 'a single end-of-stay write');
  assert.equal(endOfStayWrites[0].args[0], 0, 'the explicit value wins');
});
