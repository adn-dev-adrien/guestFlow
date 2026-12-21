// specs/payments/quote-full-or-installments.md rules 16, 17, 21 — a devis paid by transfer or by link, followed all the way to the monthly journal of the accounting export
// (real schema, real reconciliation, real recorders): money booked once, on its bank day, balanced, with the VAT split and the tourist tax of a normal direct stay.
// Fictional data only.
process.env.TZ = 'Europe/Paris'; // the zone the server declares at boot (shared/serverTimezone.js): the day these tests read is Paris's
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, USER, credit, build, reset, row, dayAt, TODAY } = require('./reconciliationFixture');
const devisModel = require('../../../domains/devis/models/devisModel');
const installmentsModel = require('../../../domains/payments/models/installmentsModel');
const { setAcquiringSinceForTests } = require('../reconciliation/qontoAcquiring');
const { applyPaymentMark } = require('../../../domains/reservations/utils/reservationPaymentMark');
const { optionalPlugin, skipWithout } = require('../../sdk/testing');

const { create: createAccountingModel } = optionalPlugin(() => require('../../accounting-export/accountingModel'));
const { entryToStructured } = optionalPlugin(() => require('../../accounting-export/accountingExport'));
const { journalEntries } = require('../../../domains/finance/utils/accounting/accountingOutput');
const NEEDS_BOOKS = { skip: skipWithout(['accounting-export']) };

db.prepare("INSERT OR IGNORE INTO pricing_rules (propertyId, label, pricePerNight) VALUES (1, 'Standard', 100)").run();
db.prepare("UPDATE properties SET touristTaxMode = 'per_day_per_person', touristTaxPerDayPerPerson = 1.5 WHERE id = 1").run();

const settle = ({ acompte = false } = {}) => {
  db.prepare('UPDATE app_settings SET directDepositEnabled = ?, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1').run(acompte ? 1 : 0);
  db.prepare('UPDATE properties SET depositEnabled = ?, depositPercent = 30 WHERE id = 1').run(acompte ? 1 : 0);
};
const clean = () => {
  ['reservation_installments', 'payment_links', 'devis_payment_events', 'reservation_nights'].forEach((t) => { try { db.prepare(`DELETE FROM ${t}`).run(); } catch { /* table absent */ } });
  db.prepare('DELETE FROM reservations').run();
};
test.beforeEach(() => { reset(); clean(); settle(); });

const at = (day, hour = 9) => `${day}T${String(hour).padStart(2, '0')}:00:00.000Z`;
let week = 0;
/** A devis sent: its number, total and printed installments, in cents. */
function sentDevis(over = {}) {
  week += 1;
  const created = devisModel.create({
    propertyId: 1, clientId: 1, startDate: dayAt(150 + 7 * week), endDate: dayAt(153 + 7 * week), checkInTime: '16:00', checkOutTime: '10:00', platform: 'direct',
    adults: 2, children: 0, teens: 0, babies: 0, singleBeds: 0, doubleBeds: 0, babyBeds: 0, options: [], selectedOptions: [], customPrice: '', discountPercent: 0, ...over,
  });
  assert.ok(created.data, JSON.stringify(created));
  const snapshot = devisModel.recordOfferSnapshot(created.data.id);
  const number = db.prepare('SELECT devisNumber FROM reservations WHERE id = ?').get(created.data.id).devisNumber;
  const cents = (e) => Math.round(e * 100);
  return { id: created.data.id, number, snapshot, total: cents(snapshot.total), parts: (snapshot.installments || []).map((i) => cents(i.amount)) };
}
const stayOf = (devisId) => db.prepare('SELECT convertedReservationId AS id FROM reservations WHERE id = ?').get(devisId).id;
const wire = (id, cents, day, label, counterpartyName = 'M. DUPONT') => credit(id, cents, { settledAt: at(day), counterpartyName, label });

const monthOf = (day) => ({ year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) });
/** The journal rows of the month of `day`, for the stays `ids` only, as the export builds them. */
function journal(day, ids) {
  const wanted = new Set(ids.map(Number));
  return journalEntries(monthOf(day), createAccountingModel(db)).filter((e) => wanted.has(Number(e.reservationId)));
}
const round2 = (n) => Math.round(Number(n) * 100) / 100;
/** `{ account: net debit - credit }` of entries, and the debit and credit totals. */
function books(entries) {
  const net = {};
  let debit = 0;
  let creditTotal = 0;
  for (const entry of entries) {
    for (const line of entryToStructured(entry).lines) {
      net[line.compte] = round2((net[line.compte] || 0) + Number(line.debit || 0) - Number(line.credit || 0));
      debit = round2(debit + Number(line.debit || 0));
      creditTotal = round2(creditTotal + Number(line.credit || 0));
    }
  }
  return { net, debit, credit: creditTotal };
}


const fr = (cents) => round2(cents / 100);
const ttcOf = (entries) => round2(entries.reduce((t, e) => t + Number(e.encaissementTtc || 0), 0));
const kinds = (entries) => entries.map((e) => `${e.kind}${e.installment ? e.installment.number : ''}@${e.paidDate}`).sort();
/** The VAT split of entries, by account — what the accountant reads. */
const withoutClient = (net) => Object.fromEntries(Object.entries(net).filter(([account]) => !/^C/.test(account)));

/** The same devis, converted and marked paid by hand on `day` (the reference the reconciled road must equal). */
function paidByHand(d, day, { deposit = false } = {}) {
  const conversion = devisModel.convertToReservation(d.id, {});
  assert.ok(conversion.data, JSON.stringify(conversion));
  const stay = Number(conversion.data.reservationId);
  const body = deposit ? { depositPaid: true, depositPaidDate: day, balancePaid: true, balancePaidDate: day } : { balancePaid: true, balancePaidDate: day };
  const answer = applyPaymentMark({ reservationId: stay, body, user: USER });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return stay;
}

// specs/payments/quote-full-or-installments.md rule 16 — a devis paid in full by a reconciled transfer is one sale, dated on the credit day, balanced, split as a stay marked paid by hand.
test('rule 16 — full transfer: one balanced sale on the credit day, the VAT split and the tourist tax of the same stay marked paid by hand', NEEDS_BOOKS, async () => {
  const d = sentDevis();
  const twin = sentDevis();
  const day = dayAt(-5);
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.total, day, `${d.number} INTEGRAL`)], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const stay = stayOf(d.id);
  assert.ok(stay, 'converted');
  const mine = journal(day, [stay]);
  assert.deepEqual(kinds(mine), [`balance@${day}`], 'exactly one sale, on the bank credit day');
  const sold = books(mine);
  assert.equal(sold.debit, sold.credit, 'balanced');
  assert.equal(sold.debit, fr(d.total), 'the whole credit, to the cent');
  assert.equal(mine.filter((e) => e.kind !== 'balance').length, 0);

  const handStay = paidByHand(twin, day);
  const hand = books(journal(day, [handStay]));
  assert.deepEqual(withoutClient(sold.net), withoutClient(hand.net), 'same accounts, same VAT, same tourist tax as the stay marked paid by hand');
  assert.ok(sold.net['46710000'] < 0, 'the tourist tax is on its pass-through account, as for a normal direct stay');
  assert.equal(journal(dayAt(-5 - 40), [stay]).length, 0, 'nothing in another month');
});

// specs/payments/quote-full-or-installments.md rule 16 — with the general acompte ON the stay keeps a deposit: the one credit pays deposit then balance, no duplicate, no missing cent.
test('rule 16 — full transfer on a stay keeping an acompte: the credit is booked as deposit + balance, once each, summing to the credit', NEEDS_BOOKS, async () => {
  settle({ acompte: true });
  const d = sentDevis();
  const twin = sentDevis();
  const day = dayAt(-6);
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.total, day, `${d.number} INTEGRAL`)], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const stay = stayOf(d.id);
  assert.ok(stay, 'converted');
  const deposit = Math.round(Number(row(stay).depositAmount) * 100);
  assert.ok(deposit > 0, 'the stay keeps its acompte');
  const mine = journal(day, [stay]);
  assert.deepEqual(kinds(mine), [`balance@${day}`, `deposit@${day}`], 'one deposit and one balance, no duplicate, none missing');
  const sold = books(mine);
  assert.equal(sold.debit, sold.credit, 'balanced');
  assert.equal(ttcOf(mine), fr(d.total), 'the pair sums to the credit');
  assert.equal(ttcOf(mine.filter((e) => e.kind === 'deposit')), fr(deposit));

  const hand = books(journal(day, [paidByHand(twin, day, { deposit: true })]));
  assert.deepEqual(withoutClient(sold.net), withoutClient(hand.net), 'the VAT split of the stay marked paid by hand');
});

/** A devis paid by the Acompte credit on `acompteDay`, then ECH2 and ECH3 credits on their own days. */
async function planPaidByCredits({ days }) {
  const d = sentDevis();
  const { controller, transactions } = build({ startDate: dayAt(-90) });
  transactions.upsertMany([wire('a1', d.parts[0], days[0], `${d.number} ACOMPTE`)], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const stay = stayOf(d.id);
  assert.ok(stay, 'converted by the Acompte');
  // Each later credit is read by a later run of the job, as on the account.
  for (const [id, part, day, suffix] of [['a2', d.parts[1], days[1], 'ECH2'], ['a3', d.parts[2], days[2], 'ECH3']]) {
    const later = build({ startDate: dayAt(-90) });
    later.transactions.upsertMany([wire(id, part, day, `${d.number} ${suffix}`)], { bankAccountId: 'acc-1' });
    await later.controller.readNow({});
  }
  return { d, stay, controller };
}
const PLAN_DAYS = () => [dayAt(-75), dayAt(-40), dayAt(-4)];

// specs/payments/quote-full-or-installments.md rules 16, 21 — each installment is booked on its own credit day; Σ = the stay total, VAT and tax shares sum to the stay's.
test('rules 16, 21 — acompte then ECH2 and ECH3 in later months: each booked on its credit day, the three sum to the stay', NEEDS_BOOKS, async () => {
  const days = PLAN_DAYS();
  const { d, stay } = await planPaidByCredits({ days });
  assert.deepEqual(installmentsModel.listFor(stay).map((p) => p.paid), [1, 1, 1], 'ECHn credits settle the next installments');
  const perMonth = days.map((day) => journal(day, [stay]));
  perMonth.forEach((entries, i) => {
    assert.deepEqual(kinds(entries), [`installment${i + 1}@${days[i]}`], `installment ${i + 1} on its own credit day`);
    assert.equal(ttcOf(entries), fr(d.parts[i]), `installment ${i + 1} books its printed amount`);
    const b = books(entries);
    assert.equal(b.debit, b.credit, `installment ${i + 1} balanced`);
  });
  const all = perMonth.flat();
  assert.equal(ttcOf(all), fr(d.total), 'the three installments sum to the stay total, to the cent');

  const twin = sentDevis();
  const handStay = paidByHand(twin, days[2]);
  const hand = books(journal(days[2], [handStay]));
  const summed = {};
  for (const entry of all) for (const [account, value] of Object.entries(books([entry]).net)) summed[account] = round2((summed[account] || 0) + value);
  const sumOf = (net, account) => net[account] || 0;
  for (const account of Object.keys(withoutClient(hand.net))) {
    assert.ok(Math.abs(sumOf(summed, account) - sumOf(hand.net, account)) <= 0.02, `${account}: plan ${sumOf(summed, account)} vs stay paid by hand ${sumOf(hand.net, account)}`);
  }
  assert.ok(Math.abs(sumOf(summed, '46710000') - sumOf(hand.net, '46710000')) <= 0.01, 'the tourist tax shares sum to the stay\'s tax');
});

const financeController = require('../../../domains/finance/controllers/financeController');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
/** « Suivi taxe de séjour » of a month, as the page reads it. */
function taxPage(month) {
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  financeController.touristTax({ query: { month } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body;
}

// specs/payments/direct-installments.md rule 51, and specs/tourist-tax/tourist-tax-declaration-month-stay-end.md rule 7 — the tax of a plan born from a devis is on the page of the stay month with only installment 1 paid.
test('specs/payments/direct-installments.md rule 51 — a plan stay born from a devis, installments 2 and 3 unpaid: its tourist tax is declared at the stay month, for its whole amount', NEEDS_BOOKS, async (t) => {
  const d = sentDevis();
  const { controller, transactions } = build({ startDate: dayAt(-90) });
  transactions.upsertMany([wire('t1', d.parts[0], dayAt(-5), `${d.number} ACOMPTE`)], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const stay = stayOf(d.id);
  assert.deepEqual(installmentsModel.listFor(stay).map((p) => p.paid), [1, 0, 0]);
  const { startDate, endDate, touristTaxTotal } = row(stay);
  const lastNight = addDaysToIsoDate(endDate, -1);
  // The page refuses future months: it is read the day after the stay.
  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${endDate}T12:00:00`).getTime() });
  const found = taxPage(lastNight.slice(0, 7)).reservations.filter((r) => r.reservationId === stay && !r.addedGuestsRow);
  assert.equal(found.length, 1, `listed once in ${lastNight.slice(0, 7)} (stay ${startDate} → ${endDate})`);
  assert.equal(found[0].taxAmount, Number(touristTaxTotal));
  assert.ok(Number(touristTaxTotal) > 0);
  const elsewhere = taxPage(addDaysToIsoDate(endDate, -45).slice(0, 7));
  assert.equal(elsewhere.reservations.filter((r) => r.reservationId === stay).length, 0, 'in that month only');
  t.mock.timers.reset();
  const booked = books(journal(dayAt(-5), [stay]));
  assert.equal(booked.debit, fr(d.parts[0]));
});

// specs/payments/quote-full-or-installments.md rules 16, 21 — « Défaire » on the auto-confirmed credits: the money's entry leaves the journal, the stay stays.
test('rule 16 — « Défaire » on the paiement intégral credit: the sale leaves the journal, the stay remains', NEEDS_BOOKS, async () => {
  const d = sentDevis();
  const day = dayAt(-5);
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.total, day, `${d.number} INTEGRAL`)], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const stay = stayOf(d.id);
  assert.equal(journal(day, [stay]).length, 1);
  const undone = controller.undo({ transactionId: 't1', user: USER });
  assert.ok(undone.status < 400, JSON.stringify(undone.body));
  assert.deepEqual(journal(day, [stay]), [], 'no entry for that money any more');
  assert.equal(row(stay).kind, 'reservation', 'the stay remains');
  assert.equal(row(stay).balancePaid, 0);
});

test('rule 16 — « Défaire » on the Acompte credit: installment 1 leaves the journal, the plan and the stay remain', NEEDS_BOOKS, async () => {
  const d = sentDevis();
  const day = dayAt(-5);
  const { controller, transactions } = build();
  transactions.upsertMany([wire('t1', d.parts[0], day, `${d.number} ACOMPTE`)], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const stay = stayOf(d.id);
  assert.deepEqual(kinds(journal(day, [stay])), [`installment1@${day}`]);
  const undone = controller.undo({ transactionId: 't1', user: USER });
  assert.ok(undone.status < 400, JSON.stringify(undone.body));
  assert.deepEqual(journal(day, [stay]), []);
  assert.deepEqual(installmentsModel.listFor(stay).map((p) => p.paid), [0, 0, 0]);
  assert.equal(row(stay).kind, 'reservation');
});

// specs/accounting/journal-on-bank-credit-day.md rules 5, 12 (and specs/payments/quote-full-or-installments.md rule 17) — the Qonto « Payer l'acompte » link, paid and not yet credited, is the first installment dated the next day.
test('specs/accounting/journal-on-bank-credit-day.md rule 12 — an installment-deposit link paid on a devis: installment 1 in the journal like the Acompte credit, dated the day after the payment while unreconciled', NEEDS_BOOKS, async () => {
  const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');
  const { ensureInstallmentDepositLink } = require('../../../domains/payments/utils/paymentRequestService');
  const { installmentDepositOf, installmentDepositComponents } = require('../../../domains/pricing/utils/quoteInstallmentDeposit');
  const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
  const d = sentDevis();
  // Another guest, so the Acompte credit of the twin cannot be mistaken for the open installment 1 of the stay the link paid (same amounts).
  const twin = sentDevis({ clientId: 2 });
  const payDay = dayAt(-4);
  // The same Acompte paid by a reconciled credit on that day (read first: once the other stay's installment 1 waits for its payout, an equal amount would be proposed on it).
  const bankDay = addDaysToIsoDate(payDay, 1);
  const { controller, transactions } = build({ startDate: dayAt(-90) });
  transactions.upsertMany([wire('t1', twin.parts[0], bankDay, `${twin.number} ACOMPTE`, 'MME ROSSI')], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const byCredit = journal(bankDay, [stayOf(twin.id)]);
  assert.deepEqual(kinds(byCredit), [`installment1@${bankDay}`]);
  const provider = { id: 'qonto', label: 'Qonto', createLink: async () => ({ id: 'idl_e2e', url: 'https://pay.example.test/idl', status: 'open', expiresAt: '0001-01-01T00:00:00Z' }), cancelLink: async () => {}, getPayment: async () => ({ paid: false, pending: false }) };
  const link = await ensureInstallmentDepositLink({
    database: db, paymentLinksModel, provider, installmentDepositOf: (id) => installmentDepositOf(db, id), resolveInstallmentDepositItems: (id) => installmentDepositComponents(db, id),
  }, d.id);
  const result = await processPaidLink({
    database: db, devisModel, paymentLinksModel, link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: 'pay_e2e', paidAt: at(payDay, 10) },
    sendConfirmation: async () => {}, checkConflict: () => false, notifyPaymentReceived: async () => {},
  });
  assert.equal(result.effect, 'converted', JSON.stringify(result));
  const stay = stayOf(d.id);
  assert.deepEqual(installmentsModel.listFor(stay).map((p) => p.paid), [1, 0, 0]);
  const byLink = journal(bankDay, [stay]);
  assert.deepEqual(kinds(byLink), [`installment1@${bankDay}`], 'dated the day after the payment (the expected Qonto payout day)');
  assert.deepEqual(journal(payDay, [stay]).filter((e) => e.paidDate === payDay), [], 'not on the payment day');

  assert.deepEqual(withoutClient(books(byLink).net), withoutClient(books(byCredit).net), 'same amount, same VAT split, same tourist tax share');
  const b = books(byLink);
  assert.equal(b.debit, b.credit);
});
