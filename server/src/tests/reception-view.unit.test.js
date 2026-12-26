const test = require('node:test');
const assert = require('node:assert/strict');

const {
  toReceptionReservationView,
  toReceptionReservationList,
  toReceptionPropertyView,
  toReceptionPaymentPatch,
  toReceptionStayPayment,
  toReceptionSasCommit,
} = require('../domains/reservations/utils/receptionView');

// specs/sas/reception-role-checkin-only.md §3.2 — the money guard. Door money (caution / complement) is
// kept; total / deposit / balance / remaining / commission / tourist-tax / contribs and client PII
// are dropped. Whitelist, so a new financial field can never leak.

const FULL_RESERVATION = {
  id: 7,
  reservationNumber: 'R-2026-007',
  kind: 'reservation',
  clientId: 3,
  firstName: 'Marie',
  lastName: 'Durand',
  email: 'marie@example.com',
  phone: '+33600000000',
  propertyId: 2,
  propertyName: 'Gîte du Lac',
  propertyPhoto: '/uploads/lac.jpg',
  platform: 'Airbnb',
  startDate: '2026-08-01',
  endDate: '2026-08-08',
  checkInTime: '16:00',
  checkOutTime: '10:00',
  adults: 2,
  children: 1,
  teens: 0,
  babies: 0,
  babyBeds: 1,
  doubleBeds: 2,
  singleBeds: 1,
  notes: 'Late arrival',
  bedLinenAlert: 'no-linen',
  // Door money — kept (incl. the cash/date/detail markers a re-opened SAS pre-fills from).
  cautionAmount: 300,
  cautionReceived: 0,
  cautionReturned: 0,
  complementAmount: 45,
  complementPaid: 0,
  complementPaidCash: 0,
  endOfStayComplementAmount: 0,
  endOfStayComplementPaid: 0,
  endOfStayComplementPaidCash: 0,
  endOfStayComplementPaidDate: null,
  endOfStayComplementDetail: '[{"label":"Serviette","amount":8}]',
  // Operational SAS fields — kept.
  departureHandoverNote: 'Clés dans la boîte',
  extinguisherSealOkAtDeparture: 1,
  // Status flags — kept.
  checkInReady: 1,
  checkInDone: 0,
  checkOutDone: 0,
  arrivalSasDoneAt: null,
  departureSasDoneAt: null,
  // Finance — MUST be dropped.
  totalPrice: 980,
  customPrice: 980,
  clientGrossAmount: 1000,
  commissionAmount: 20,
  depositAmount: 294,
  depositAmountOverride: '',
  depositPaid: 1,
  depositPaidDate: '2026-06-01',
  balanceAmount: 686,
  balancePaid: 0,
  remainingDue: 686,
  paymentComplete: false,
  discountPercent: 0,
  touristTaxAmount: 12,
  platformCommissionAmount: 20,
  options: [
    // A séjour line (stay money): its prices must be stripped.
    { id: 1, optionId: 5, title: 'Ménage', description: 'Forfait ménage', quantity: 1, autoOptionType: 'cleaning', totalPrice: 60, unitPrice: 60, originalTotalPrice: 60, acompteContribTtc: 10, inComplement: 0, offered: 0, sasArrivalOrigin: 0 },
    // A complement line the arrival SAS itself added (door money): its amount must SURVIVE so the
    // SAS reopens pre-filled (specs/sas/reopen-completed-sas.md §5).
    { id: 2, customOptionId: 11, isCustom: 1, title: 'Linge de toilette', description: 'Linge de toilette', quantity: 1, unitPrice: 32, totalPrice: 32, originalTotalPrice: 32, acompteContribTtc: null, inComplement: 1, offered: 0, sasArrivalOrigin: 1 },
  ],
  resources: [
    { id: 9, resourceId: 4, name: 'Kayak', quantity: 2, totalPrice: 40, unitPrice: 20, inComplement: 1, offered: 1 },
  ],
};

const KEPT_KEYS = [
  'id', 'reservationNumber', 'kind', 'clientId', 'firstName', 'lastName', 'propertyId',
  'propertyName', 'propertyPhoto', 'platform', 'startDate', 'endDate', 'checkInTime',
  'checkOutTime', 'adults', 'children', 'teens', 'babies', 'babyBeds', 'doubleBeds', 'singleBeds',
  'notes', 'bedLinenAlert',
  'cautionAmount', 'cautionReceived', 'cautionReturned', 'complementAmount', 'complementPaid',
  'complementPaidCash', 'endOfStayComplementAmount', 'endOfStayComplementPaid',
  'endOfStayComplementPaidCash', 'endOfStayComplementPaidDate', 'endOfStayComplementDetail',
  'departureHandoverNote', 'extinguisherSealOkAtDeparture', 'checkInReady', 'checkInDone',
  'checkOutDone', 'arrivalSasDoneAt', 'departureSasDoneAt',
];

const DROPPED_KEYS = [
  'email', 'phone', 'totalPrice', 'customPrice', 'clientGrossAmount', 'commissionAmount',
  'depositAmount', 'depositAmountOverride', 'depositPaid', 'depositPaidDate', 'balanceAmount',
  'balancePaid', 'remainingDue', 'paymentComplete', 'discountPercent', 'touristTaxAmount',
  'platformCommissionAmount',
];

test('toReceptionReservationView keeps every operational + door-money field', () => {
  const view = toReceptionReservationView(FULL_RESERVATION);
  for (const key of KEPT_KEYS) {
    assert.ok(key in view, `expected "${key}" to survive`);
    assert.deepEqual(view[key], FULL_RESERVATION[key], key);
  }
});

test('toReceptionReservationView drops every finance + PII field', () => {
  const view = toReceptionReservationView(FULL_RESERVATION);
  for (const key of DROPPED_KEYS) {
    assert.ok(!(key in view), `expected "${key}" to be stripped, got ${JSON.stringify(view[key])}`);
  }
});

test('toReceptionReservationView strips prices off séjour option / resource lines', () => {
  const view = toReceptionReservationView(FULL_RESERVATION);
  assert.deepEqual(view.options[0], {
    id: 1, optionId: 5, customOptionId: undefined, title: 'Ménage', description: 'Forfait ménage',
    quantity: 1, billedUnits: undefined, displayCount: undefined, autoOptionType: 'cleaning', isCustom: undefined, inComplement: 0, offered: 0, sasArrivalOrigin: 0,
  });
  assert.deepEqual(view.resources, [{ id: 9, resourceId: 4, name: 'Kayak', quantity: 2, billedUnits: undefined, inComplement: 1, offered: 1 }]);
  // No stay-money key survives on a séjour line or a resource line.
  for (const line of [view.options[0], ...view.resources]) {
    for (const priceKey of ['totalPrice', 'unitPrice', 'originalTotalPrice', 'amount', 'acompteContribTtc']) {
      assert.ok(!(priceKey in line), `${priceKey} leaked on a line`);
    }
  }
});

// specs/sas/reception-role-checkin-only.md rule 12bis — a complement line is DOOR money: its amount is
// exactly what reception collects (rule 3), and the reopened arrival SAS rebuilds its own lines
// from it. The SAS reopen markers (complementPaidCash, endOfStayComplementPaidCash/Date/Detail,
// departureHandoverNote, extinguisherSealOkAtDeparture) survive for the same reason — pinned by
// the KEPT_KEYS walk above.
test('toReceptionReservationView keeps the amount of a complement line', () => {
  const view = toReceptionReservationView(FULL_RESERVATION);
  const sasLine = view.options[1];
  assert.equal(sasLine.unitPrice, 32);
  assert.equal(sasLine.totalPrice, 32);
  assert.equal(sasLine.sasArrivalOrigin, 1);
  // The contribution split stays stay-money even on a complement line.
  for (const priceKey of ['originalTotalPrice', 'acompteContribTtc', 'soldeContribTtc']) {
    assert.ok(!(priceKey in sasLine), `${priceKey} leaked on the complement line`);
  }
});

test('toReceptionReservationView is null-safe and list maps', () => {
  assert.equal(toReceptionReservationView(null), null);
  const list = toReceptionReservationList([FULL_RESERVATION, FULL_RESERVATION]);
  assert.equal(list.length, 2);
  assert.ok(!('totalPrice' in list[0]));
});

test('toReceptionPaymentPatch keeps only the 3 status flags, drops finance fields', () => {
  const patch = toReceptionPaymentPatch({
    checkInReady: true, checkInDone: false, checkOutDone: true,
    depositPaid: true, balancePaid: true, complementPaid: true, complementPaidCash: true,
    cautionReceived: true, cautionReturned: true, depositAmount: 300, cautionAmount: 500,
  });
  assert.deepEqual(patch, { checkInReady: true, checkInDone: false, checkOutDone: true });
});

test('toReceptionPaymentPatch is null-safe', () => {
  assert.deepEqual(toReceptionPaymentPatch(null), { checkInReady: undefined, checkInDone: undefined, checkOutDone: undefined });
});

test('toReceptionPropertyView keeps display fields, drops pricing', () => {
  const view = toReceptionPropertyView({
    id: 2, name: 'Gîte du Lac', photo: '/uploads/lac.jpg', color: '#123456', sortOrder: 1, isActive: 1,
    basePrice: 120, defaultCautionAmount: 300, cleaningPrice: 60, priceProgressiveTiers: '[]',
  });
  assert.deepEqual(view, { id: 2, name: 'Gîte du Lac', photo: '/uploads/lac.jpg', color: '#123456', sortOrder: 1, isActive: 1 });
  for (const key of ['basePrice', 'defaultCautionAmount', 'cleaningPrice', 'priceProgressiveTiers']) {
    assert.ok(!(key in view), `${key} leaked`);
  }
});

// specs/sas/reception-sas-today-only.md §3.2 rule 9 — the view also carries the SERVER-resolved locks, so
// the client never does date math. `now` is injected here to pin every branch.
const at = (y, m, d, h = 0) => new Date(y, m - 1, d, h);
const STAY = { id: 7, startDate: '2026-08-04', endDate: '2026-08-06', arrivalSasDoneAt: null, departureSasDoneAt: null };

test('reception view — on the arrival day: arrival editable, departure still future', () => {
  const view = toReceptionReservationView(STAY, at(2026, 8, 4, 16));
  assert.equal(view.arrivalSasLock, null);
  assert.equal(view.departureSasLock, 'future');
  assert.equal(view.checkInStatusEditable, true);
  assert.equal(view.checkOutStatusEditable, false);
});

test('reception view — on the departure day: arrival past, departure editable', () => {
  const view = toReceptionReservationView(STAY, at(2026, 8, 6, 9));
  assert.equal(view.arrivalSasLock, 'past');
  assert.equal(view.departureSasLock, null);
  assert.equal(view.checkInStatusEditable, false);
  assert.equal(view.checkOutStatusEditable, true);
});

test('reception view — a committed SAS reads « done » but keeps its status toggle open in-window', () => {
  const view = toReceptionReservationView({ ...STAY, arrivalSasDoneAt: '2026-08-04 15:12:00' }, at(2026, 8, 4, 18));
  assert.equal(view.arrivalSasLock, 'done');
  assert.equal(view.checkInStatusEditable, true);
});

test('reception view — inside the 04:00 tail the arrival is still editable', () => {
  const view = toReceptionReservationView(STAY, at(2026, 8, 5, 2));
  assert.equal(view.arrivalSasLock, null);
  assert.equal(view.checkInStatusEditable, true);
  assert.equal(toReceptionReservationView(STAY, at(2026, 8, 5, 4)).arrivalSasLock, 'past');
});

test('toReceptionReservationList resolves the locks against the same instant', () => {
  const [view] = toReceptionReservationList([STAY], at(2026, 8, 4, 16));
  assert.equal(view.arrivalSasLock, null);
  assert.equal(view.departureSasLock, 'future');
});

// ── specs/sas/collect-stay-payment-at-check-in.md §3.6 — the stay is admin-only ───────────────────────

test('toReceptionStayPayment: the step is off and NO amount is served', () => {
  const view = toReceptionStayPayment();
  assert.equal(view.applicable, false);
  assert.deepEqual(Object.keys(view), ['applicable']);
});

test('toReceptionSasCommit: the stay settlement is dropped, the rest of the check-in rides through', () => {
  const body = toReceptionSasCommit({
    stayPaid: true, stayPaidCash: true,
    cautionReceived: true, complementSettled: true, complementItems: [{ label: 'Taie', amount: 5 }],
  });
  assert.equal('stayPaid' in body, false);
  assert.equal('stayPaidCash' in body, false);
  assert.equal(body.cautionReceived, true);
  assert.equal(body.complementSettled, true);
  assert.equal(body.complementItems.length, 1);
});

test('toReceptionSasCommit: an empty body stays usable (no throw on a missing payload)', () => {
  assert.deepEqual(toReceptionSasCommit(undefined), {});
});

test('toReceptionReservationView derives the night-block flags from the times, not the stored columns', () => {
  const stale = toReceptionReservationView({ ...FULL_RESERVATION, checkInTime: '15:00', checkOutTime: '10:00', blocksPreviousNight: 1, blocksNextNight: 1 });
  assert.equal(stale.blocksPreviousNight, 0);
  assert.equal(stale.blocksNextNight, 0);
  const early = toReceptionReservationView({ ...FULL_RESERVATION, checkInTime: '09:00', checkOutTime: '18:00', blocksPreviousNight: 0, blocksNextNight: 0 });
  assert.equal(early.blocksPreviousNight, 1);
  assert.equal(early.blocksNextNight, 1);
});
