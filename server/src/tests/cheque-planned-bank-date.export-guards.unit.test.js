// specs/payments/cheque-planned-bank-date.md rule 23 — no payment is written in two downloaded files, or in none.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['accounting-export', 'sas'])) return;
const {
  db, TODAY, MONTH, planned, cheque, settlements, arrive, depart, arrivingToday, row, state, entriesOf, download, forgetDownloads,
} = require('./chequeSasExportFixture');
const { connect, chequeStay, creditCheque } = require('./chequePlannedBankDateFixture');
const service = require('../domains/payments/utils/paymentSettlementService');
const sales = require('../domains/payments/models/standaloneSalesModel');
const standaloneSale = require('../domains/payments/utils/standaloneSale');

const chequesIn = (month, id) => entriesOf(month).filter((e) => e.cheque && (!id || e.reservationId === id)).map((e) => [e.paidDate, Math.round(e.encaissementTtc * 100)]);
const transfer = [{ method: 'transfer', amountCents: 50000 }];
const asCheque = [{ method: 'cheque', amountCents: 50000, plannedBankDate: '2026-12-15' }]; // date-literal-ok: planned day of the fixed months under test
const change = (stay, date, tenders) => service.modify({ reservationId: stay.id, settlementId: stay.settlementId, date, tenders });
const exportedNovember = () => new Date('2026-12-02T09:00:00'); // date-literal-ok: the download of the fixed month under test

test('a payment in a downloaded file cannot become a cheque — 409 naming the month, nothing changes', () => {
  forgetDownloads();
  connect(true);
  const stay = chequeStay({ paidDate: '2026-11-28', planned: null }); // date-literal-ok: fixed month under test
  settlements.replace(stay.settlementId, { paidDate: '2026-11-28', lines: transfer }); // date-literal-ok: fixed month under test
  download('2026-11', exportedNovember());
  const before = settlements.listFor(stay.id);
  const res = change(stay, '2026-11-28', asCheque); // date-literal-ok: fixed month under test
  assert.equal(res.status, 409);
  assert.match(res.error, /export comptable de novembre 2026/);
  assert.deepEqual(settlements.listFor(stay.id), before);
});

test('a card payment of the check-in already downloaded cannot become a cheque at the SAS', () => {
  forgetDownloads();
  const id = arrivingToday();
  arrive(id, { arrivalPaymentMode: 'card', complementSettled: true });
  download();
  const before = state(id);
  const res = arrive(id, { stayPaymentCheque: cheque, arrivalPaymentCheque: cheque, arrivalPaymentSplit: false });
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.equal(res.body.code, 'PAYMENT_EXPORTED');
  assert.deepEqual(state(id), before);
});

test('internal cash is in no file: it may become a cheque after the download', () => {
  forgetDownloads();
  const id = arrivingToday();
  arrive(id, { arrivalPaymentMode: 'cash', complementSettled: true, complementPaidCash: true });
  download();
  const res = arrive(id, { stayPaymentCheque: cheque, arrivalPaymentCheque: cheque, arrivalPaymentSplit: false });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
});

test('a pending cheque changes method only on a day whose month is not downloaded', () => {
  forgetDownloads();
  connect(true);
  const stay = chequeStay({ paidDate: '2026-11-28', planned: '2026-12-15' }); // date-literal-ok: fixed month under test
  download('2026-11', exportedNovember());
  const res = change(stay, '2026-11-28', transfer); // date-literal-ok: fixed month under test
  assert.equal(res.status, 409);
  assert.equal(res.code, 'DATE_IN_EXPORTED_MONTH');
  assert.equal(change(stay, TODAY, transfer).ok, true);
});

test('an exported cheque keeps its method', () => {
  forgetDownloads();
  const id = arrivingToday();
  connect(false);
  arrive(id, { arrivalPaymentCheque: { plannedBankDate: TODAY } });
  download();
  const before = state(id);
  const res = arrive(id, {
    arrivalPaymentMode: 'card', complementSettled: true, stayPaid: true, arrivalPaymentSplit: false,
  });
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.equal(res.body.code, 'CHEQUE_EXPORTED');
  assert.deepEqual(state(id), before);
  connect(true);
});

test('a pending cheque given up at the SAS is money of today', () => {
  forgetDownloads();
  connect(true);
  const id = arrivingToday();
  arrive(id, { arrivalPaymentCheque: cheque });
  const past = `${TODAY.slice(0, 4) - 1}-${TODAY.slice(5, 8)}01`;
  db.prepare('UPDATE reservations SET complementPaidDate = ?, balancePaidDate = ? WHERE id = ?').run(past, past, id);
  download(past.slice(0, 7));
  const res = arrive(id, {
    arrivalPaymentMode: 'card', complementSettled: true, stayPaid: true, arrivalPaymentSplit: false,
  });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(row(id).complementPaidDate, TODAY);
  assert.equal(row(id).balancePaidDate, TODAY);
});

test('a downloaded cheque recorded again with another received date keeps its exported day', () => {
  forgetDownloads();
  connect(false);
  const stay = chequeStay({ paidDate: '2026-11-05', planned: '2026-11-10' }); // date-literal-ok: fixed month under test
  download('2026-11', exportedNovember());
  settlements.removeByIds(stay.id, [stay.settlementId]);
  db.prepare('UPDATE reservations SET balancePaidDate = ? WHERE id = ?').run('2026-11-06', stay.id); // date-literal-ok: fixed month under test
  settlements.insert({
    reservationId: stay.id, targetKind: 'bucket', targetKey: 'balance', paidDate: '2026-11-06', dueCents: 50000, // date-literal-ok: fixed month under test
    parts: [{ kind: 'balance', key: 'balance', amountCents: 50000 }],
    lines: [{ method: 'cheque', amountCents: 50000, plannedBankDate: '2026-12-10' }], // date-literal-ok: fixed month under test
  });
  assert.deepEqual(chequesIn('2026-11', stay.id), [['2026-11-10', 50000]]); // date-literal-ok: fixed month under test
  assert.deepEqual(chequesIn('2026-12', stay.id), []); // date-literal-ok: fixed month under test
});

test('a cheque that already existed at the download never takes the day of a deleted one', () => {
  forgetDownloads();
  connect(false);
  const stay = chequeStay({ paidDate: '2026-11-05', planned: '2026-11-10' }); // date-literal-ok: fixed month under test
  db.prepare('UPDATE reservations SET depositAmount = 500, depositPaid = 1, depositPaidDate = ?, finalPrice = 1000 WHERE id = ?').run('2026-11-05', stay.id); // date-literal-ok: fixed month under test
  settlements.insert({
    reservationId: stay.id, targetKind: 'bucket', targetKey: 'deposit', paidDate: '2026-11-05', dueCents: 50000, // date-literal-ok: fixed month under test
    parts: [{ kind: 'deposit', key: 'deposit', amountCents: 50000 }],
    lines: [{ method: 'cheque', amountCents: 50000, plannedBankDate: '2026-12-20' }], // date-literal-ok: fixed month under test
  });
  download('2026-11', exportedNovember());
  db.prepare('UPDATE reservations SET balancePaid = 0, balancePaidDate = NULL WHERE id = ?').run(stay.id);
  settlements.sync(stay.id);
  assert.deepEqual(chequesIn('2026-11', stay.id), []); // date-literal-ok: fixed month under test
  assert.deepEqual(chequesIn('2026-12', stay.id), [['2026-12-20', 50000]]); // date-literal-ok: fixed month under test
});

test('a month downloaded before the files were described counts as downloaded', () => {
  forgetDownloads();
  connect(true);
  db.prepare("INSERT INTO plugin_settings (plugin_id, key, value) VALUES ('accounting-export', 'lastCsvExport', ?)")
    .run(JSON.stringify({ at: '2026-12-02T09:00', month: '2026-11', exports: { '2026-11': exportedNovember().getTime() } })); // date-literal-ok: the older stamp
  const stay = chequeStay({ paidDate: '2026-11-28', planned: '2026-11-30' }); // date-literal-ok: fixed month under test
  creditCheque(stay, 50000, '2026-11-30T08:00:00Z'); // date-literal-ok: fixed month under test
  assert.deepEqual(chequesIn('2026-11', stay.id), []); // date-literal-ok: fixed month under test
  assert.deepEqual(chequesIn('2026-12', stay.id), [['2026-12-01', 50000]]); // date-literal-ok: fixed month under test
});

test('a sale: an exported payment cannot become a cheque, an exported cheque keeps its day when its received date is corrected', () => {
  forgetDownloads();
  connect(false);
  const option = db.prepare("INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES ('Séance', 50, 'per_stay', 1, 'catering')").run().lastInsertRowid;
  sales.setExternalRate('catering', 20);
  const sell = () => standaloneSale.sell({ lines: [{ articleRef: `option:${option}`, quantity: 1 }], customer: { email: 'camille@example.org' } }).document.document.id;
  const byCard = sell();
  const byCheque = sell();
  const card = standaloneSale.takePayment(byCard, { tenders: [{ method: 'card', amountCents: 5000 }], paidAt: TODAY });
  const paid = standaloneSale.takePayment(byCheque, { tenders: [{ method: 'cheque', amountCents: 5000, plannedBankDate: TODAY }], paidAt: TODAY });
  download();
  const refused = standaloneSale.amendPayment(byCard, card.paymentId, { tenders: [{ method: 'cheque', amountCents: 5000, plannedBankDate: planned }] });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'PAYMENT_EXPORTED');
  const before = TODAY.endsWith('-01') ? TODAY : `${MONTH}-01`;
  assert.equal(standaloneSale.amendPayment(byCheque, paid.paymentId, { tenders: [{ method: 'cheque', amountCents: 5000, plannedBankDate: TODAY }], paidAt: before }).status, 200);
  const days = entriesOf(MONTH).filter((e) => e.cheque && e.reservationId === null).map((e) => e.paidDate);
  assert.deepEqual(days, [TODAY]);
});
