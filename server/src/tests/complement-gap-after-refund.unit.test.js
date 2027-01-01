// specs/sas/arrival-complement-gap-lines.md rule 1 + specs/payments/reservation-refunds.md rule 36 (loop dec3 tourist-tax-1) — a paid solde keeps what it
// collected, but a refund on the trop-perçu gave part of it back: a rise back to the old total owes that refund again, as the arrival complement.
// Without a refund nothing changes (the excess stays on the solde, no complement).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, stay, row, todayIso, addDaysToIsoDate } = require('./saleRound1Fixtures');

const ctrl = require('../domains/reservations/controllers/reservationsController');
const refunds = require('../domains/finance/controllers/refundsController');
const { storedBody } = require('../domains/reservations/utils/stayOrderLines');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const { create: createAccountingModel } = optionalPlugin(() => require('../plugins/accounting-export/accountingModel'));
const { create: createAccountingController } = optionalPlugin(() => require('../plugins/accounting-export/controller'));
const BOOKS = { skip: skipWithout(['accounting-export']) };

const respond = () => ({ statusCode: 200, body: null, status(s) { this.statusCode = s; return this; }, json(b) { this.body = b; return this; } });
const call = (handler, params, body) => { const res = respond(); handler({ params, body, query: {}, user: { id: 1, role: 'admin' } }, res); return res; };
const fiche = (id) => call(ctrl.getById, { id }).body;
const save = (id, patch) => ctrl.performUpdate(id, { ...storedBody(id), ...patch });

function paidStay(adults = 2) {
  const id = stay(20, { adults });
  save(id, { restatePricing: true });
  call(ctrl.updatePayment, { id: String(id) }, { balancePaid: true, balancePaidDate: todayIso() });
  return id;
}

function refundTheOverpayment(id) {
  const pre = fiche(id).ledger.rows.find((r) => r.key === 'overpayment').refundPrefill;
  const done = call(refunds.create, { id: String(id) }, {
    refundDate: todayIso(), method: 'transfer', reason: '', fromOverpayment: true, overpaymentTtc: pre.overpaymentTtc,
    lines: pre.overpaymentLines.map((l) => ({ label: 'Trop-perçu', bucket: l.bucket, amountTtc: l.amountTtc })),
  });
  assert.equal(done.statusCode, 201);
  return pre.overpaymentTtc;
}

test('price cut after the solde, refunded, then raised back: the complement is the refund', () => {
  const id = paidStay();
  assert.equal(save(id, { customPrice: 200, forceOverpayment: true }).status, 200);
  assert.equal(refundTheOverpayment(id), 100);
  assert.equal(fiche(id).complementAmount, 0);
  assert.equal(save(id, { customPrice: null }).status, 200);
  const back = fiche(id);
  assert.equal(back.finalPrice, 300);
  assert.equal(row(id).complementAmount, 100);
  assert.equal(back.remainingDue, 100);
});

test('a rise back only to the middle owes only what is missing', () => {
  const id = paidStay();
  save(id, { customPrice: 200, forceOverpayment: true });
  refundTheOverpayment(id);
  save(id, { customPrice: 250 });
  assert.equal(row(id).complementAmount, 50);
});

test('no refund: the cut then the rise back leaves the solde as it was, no complement', () => {
  const id = paidStay();
  assert.equal(save(id, { customPrice: 200, forceOverpayment: true }).status, 200);
  assert.equal(save(id, { customPrice: null }).status, 200);
  assert.equal(row(id).complementAmount, 0);
  assert.equal(fiche(id).remainingDue, 0);
});

test('a partial refund: the rise back owes the refunded part only', () => {
  const id = paidStay();
  save(id, { customPrice: 200, forceOverpayment: true });
  const pre = fiche(id).ledger.rows.find((r) => r.key === 'overpayment').refundPrefill;
  const done = call(refunds.create, { id: String(id) }, {
    refundDate: todayIso(), method: 'transfer', reason: '', fromOverpayment: true, overpaymentTtc: 40, lines: [{ label: 'Trop-perçu', bucket: pre.overpaymentLines[0].bucket, amountTtc: 40 }],
  });
  assert.equal(done.statusCode, 201);
  save(id, { customPrice: null });
  assert.equal(row(id).complementAmount, 40);
});

test('the tourist tax that fell with a party, refunded, then back: the complement is the tax given back', () => {
  db.prepare("UPDATE properties SET touristTaxPerDayPerPerson = 1.2, touristTaxMode = 'per_day_per_person' WHERE id = 9701").run();
  const id = paidStay(3);
  const before = fiche(id);
  assert.equal(before.touristTaxTotal, 10.8);
  assert.equal(save(id, { adults: 2, forceOverpayment: true }).status, 200);
  assert.equal(fiche(id).touristTaxTotal, 7.2);
  assert.equal(refundTheOverpayment(id) > 0, true);
  assert.equal(save(id, { adults: 3 }).status, 200);
  assert.equal(row(id).complementAmount, 3.6);
  const risen = fiche(id);
  assert.equal(risen.remainingDue, 3.6);
  // The gap reads the tax like the books do: the 3,60 is tax, not accommodation.
  assert.equal(risen.complementGapBasis.tax.contribCents, 720);
  assert.equal(risen.complementAdjustment.tax, 3.6);
  assert.equal(risen.complementAdjustment.accommodation, 0);
  assert.deepEqual(risen.arrivalComplementLines.map((l) => [l.kind, l.amount]), [['gapTax', 3.6]]);
});

// What the journal holds on the tax account (46710000) of a stay, over the months its entries fall in.
function taxAccountOf(id) {
  let net = 0;
  // A Set: early in a month, both days fall in the same one, read once.
  for (const month of new Set([todayIso(), addDaysToIsoDate(row(id).startDate, 1)].map((day) => day.slice(0, 7)))) {
    const [y, m] = month.split('-').map(Number);
    let answer = null;
    const res = { setHeader() {}, status() { return res; }, json(b) { answer = b; return res; } };
    createAccountingController(createAccountingModel(db)).salesJson({ query: { year: y, month: m } }, res);
    for (const e of (answer.entries || []).filter((x) => x.reservationId === id)) {
      for (const l of e.lines.filter((x) => x.compte === '46710000')) net += (l.credit || 0) - (l.debit || 0);
    }
  }
  return Math.round(net * 100) / 100;
}

test('the collected complement books the tax given back on the tax account: the journal holds the tax declared', BOOKS, () => {
  db.prepare("UPDATE properties SET touristTaxPerDayPerPerson = 1.2, touristTaxMode = 'per_day_per_person' WHERE id = 9701").run();
  const id = paidStay(3);
  save(id, { adults: 2, forceOverpayment: true });
  refundTheOverpayment(id);
  save(id, { adults: 3 });
  call(ctrl.updatePayment, { id: String(id) }, { complementPaid: true, complementPaidDate: todayIso() });
  assert.equal(JSON.parse(row(id).complementPaidSplit).taxCents, 360);
  assert.equal(taxAccountOf(id), 10.8);
});
