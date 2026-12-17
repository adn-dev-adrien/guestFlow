// specs/devis/devis-discount-line.md rules 1-16 — the stay discount line: one percentage or amount on the stay, a separate negative line
// before the total on the fiche's summary and as the last line of the devis PDF.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { validateStayDiscount } = require('../domains/pricing/utils/pricing/discounts');
const { validateStayFinance, financeErrorBody } = require('../domains/pricing/utils/financeValidation');
const { stayDiscountOf, stayDiscountFields, stayDiscountRefusal, stayDiscountHistoryText } = require('../domains/pricing/utils/stayDiscountInput');
const { buildAuditSnapshotFromPayload } = require('../domains/reservations/utils/reservationAudit');
const devisModel = require('../domains/devis/models/devisModel');
const { generateDevisPdf } = require('../domains/devis/utils/devisPdf');
const { labels } = require('../domains/devis/utils/devisPdfLabels');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const START = addDaysToIsoDate(todayIso(), 150);
const END = addDaysToIsoDate(START, 2);
const propertyId = 9301;
db.prepare("INSERT INTO properties (id, name) VALUES (?, 'Remise séjour')").run(propertyId);
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 100)").run(propertyId);
const insertOption = db.prepare("INSERT INTO options (title, price, priceType) VALUES (?, ?, 'per_stay')");
const optionA = Number(insertOption.run('Option A', 40).lastInsertRowid);
const optionB = Number(insertOption.run('Option B', 60).lastInsertRowid);
for (const id of [optionA, optionB]) db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyId, id);

// 2 nights at 100 € = 200 €, options 40 + 60 = 100 € → a base of 300 €.
const quote = (extra = {}) => calculateReservationQuote({
  db, propertyId, startDate: START, endDate: END, adults: 2,
  selectedOptions: [{ optionId: optionA, quantity: 1 }, { optionId: optionB, quantity: 1 }], ...extra,
});
const discount = (mode, value, label) => ({ stayDiscount: { mode, value, label } });

test('rule 1 — no value (empty or 0) means no discount: the quote is the one it was, key for key', () => {
  const plain = quote();
  for (const none of [undefined, null, discount('percent', 0), discount('amount', ''), discount('percent', null), discount('amount', '  ')]) {
    const q = quote(none || {});
    assert.deepEqual(q, plain);
    assert.ok(!('stayDiscount' in q) && !('stayDiscountError' in q));
  }
  assert.deepEqual(stayDiscountOf({ stayDiscountMode: 'percent', stayDiscountValue: 0 }), null);
  assert.deepEqual(stayDiscountFields({ stayDiscountMode: 'percent', stayDiscountValue: null }), { stayDiscountMode: null, stayDiscountValue: null, stayDiscountLabel: null });
});

test('rules 1, 3, 6 — a percentage comes off the base: finalPrice is net, the total follows, the quote exposes the line', () => {
  const plain = quote();
  const q = quote(discount('percent', 10, 'Remise fidélité'));
  assert.equal(plain.finalPrice, 300);
  assert.equal(q.finalPrice, 270);
  assert.equal(q.totalStayPrice, plain.totalStayPrice - 30, 'totalStayPrice = finalPrice + tourist tax');
  assert.deepEqual(q.stayDiscount, { mode: 'percent', value: 10, label: 'Remise fidélité', displayLabel: 'Remise fidélité (10 %)', amount: 30, base: 300, shares: { accommodation: 20, options: 10, resources: 0 } });
  assert.equal(q.discountAmount, plain.discountAmount, 'discountAmount stays what the other discounts took off');
  assert.equal(q.optionsTotal, plain.optionsTotal, 'the rows stay the lines as sold');
  assert.equal(q.totalPrice, plain.totalPrice);
});

test('rule 3 — a percentage is rounded half up to the cent, at most two decimals', () => {
  assert.equal(validateStayDiscount({ mode: 'percent', value: 10, baseCents: 1005 }).amountCents, 101, '1,005 € → 1,01 €');
  assert.equal(validateStayDiscount({ mode: 'percent', value: 12.5, baseCents: 30000 }).amountCents, 3750);
  assert.equal(validateStayDiscount({ mode: 'percent', value: 33.33, baseCents: 30000 }).amountCents, 9999);
  assert.equal(validateStayDiscount({ mode: 'percent', value: 100, baseCents: 30000 }).amountCents, 30000);
  assert.equal(validateStayDiscount({ mode: 'percent', value: '7,5', baseCents: 30000 }).amountCents, 2250, 'a comma is read as a decimal point');
  assert.equal(quote(discount('percent', 7.5)).stayDiscount.displayLabel, 'Réduction (7,5 %)');
});

test('rules 3, 5 — a percentage over 100, a negative, a third decimal or a mode that is neither are refused with the field\'s message', () => {
  assert.deepEqual(validateStayDiscount({ mode: 'percent', value: 100.01, baseCents: 30000 }).error, { code: 'STAY_DISCOUNT_PERCENT_ABOVE_100', message: 'Au plus 100 %' });
  for (const [mode, value] of [['percent', -5], ['percent', 10.123], ['amount', 12.345], ['amount', 'abc'], ['rebate', 10], [undefined, 10]]) {
    assert.deepEqual(validateStayDiscount({ mode, value, baseCents: 30000 }).error, { code: 'STAY_DISCOUNT_INVALID', message: 'Saisissez un nombre positif, deux décimales au plus' }, `${mode} ${value}`);
  }
  const refused = quote(discount('percent', 150));
  assert.equal(refused.stayDiscountError.code, 'STAY_DISCOUNT_PERCENT_ABOVE_100');
  assert.equal(refused.finalPrice, 300, 'a refused value takes nothing off');
  assert.ok(!('stayDiscount' in refused));
});

test('rules 4, 5 — an amount is capped by the base, to the cent: above it is refused, never clamped', () => {
  const exact = quote(discount('amount', 300));
  assert.equal(exact.finalPrice, 0);
  assert.equal(exact.stayDiscount.amount, 300);
  const over = quote(discount('amount', 300.01));
  assert.deepEqual(over.stayDiscountError, { code: 'STAY_DISCOUNT_ABOVE_BASE', message: 'Au plus 300,00 €, le montant du séjour hors taxe de séjour' });
  assert.equal(over.finalPrice, 300);
  assert.equal(quote(discount('amount', 49.99)).finalPrice, 300 - 49.99);
  assert.equal(stayDiscountRefusal(over).status, 400);
  assert.equal(stayDiscountRefusal(over).field, 'stayDiscountValue');
  assert.equal(stayDiscountRefusal(quote()), null);
});

test('rule 2 — the base is the accommodation after « Prix ajusté » and the legacy percentage, the paid options; offered lines and shop/SAS sales stay out', () => {
  const adjusted = quote({ customPrice: 150, ...discount('amount', 250) });
  assert.equal(adjusted.stayDiscount.base, 250, '150 € of accommodation + 100 € of options');
  assert.equal(adjusted.finalPrice, 0);
  const legacy = quote({ discountPercent: 10, ...discount('percent', 10) });
  assert.equal(legacy.stayDiscount.base, 280, 'the accommodation percentage applies first: 180 + 100');
  assert.equal(legacy.stayDiscount.amount, 28);
  assert.equal(legacy.finalPrice, 252);
  const offeredA = quote({ offeredOptionIds: [optionA], ...discount('percent', 50) });
  assert.equal(offeredA.stayDiscount.base, 260, 'the offered option is out of the base');
  const facts = { [`opt:${optionA}`]: { source: 'sas', settledCents: 0, soldAt: '', lineId: 1 }, [`opt:${optionB}`]: { source: 'shop', settledCents: 0, soldAt: '', lineId: 2 } };
  const afterSale = quote({ lineFacts: facts, ...discount('percent', 50) });
  assert.equal(afterSale.stayDiscount.base, 200, 'SAS and shop sales keep their catalogue price');
  const paid = quote({ lineFacts: { [`opt:${optionA}`]: { source: 'fiche', settledCents: 4000, soldAt: '', lineId: 1 } }, ...discount('percent', 50) });
  assert.equal(paid.stayDiscount.base, 300, 'a line that already received money stays in the base');
});

test('rule 2 — the tourist tax is never in the base: it is on top of the net finalPrice', () => {
  const taxedId = 9302;
  db.prepare("INSERT INTO properties (id, name, touristTaxMode, touristTaxPerDayPerPerson) VALUES (?, 'Taxe', 'per_day_per_person', 1.5)").run(taxedId);
  db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 100)").run(taxedId);
  const taxed = (extra = {}) => calculateReservationQuote({ db, propertyId: taxedId, startDate: START, endDate: END, adults: 2, ...extra });
  const plain = taxed();
  assert.ok(plain.touristTaxTotal > 0, 'the stay owes a tourist tax');
  const q = taxed(discount('percent', 100));
  assert.equal(q.stayDiscount.base, 200, 'the base is the accommodation alone');
  assert.equal(q.finalPrice, 0);
  assert.equal(q.touristTaxTotal, plain.touristTaxTotal);
  assert.equal(q.totalStayPrice, plain.touristTaxTotal, 'the tax is still due in full');
});

test('rule 7 — the discount is shared over accommodation, options and resources in cents; each family\'s VAT is cut on its net', () => {
  const q = quote(discount('amount', 100.01));
  const net = q.accommodationNetPrice + q.optionsNetPrice + q.resourcesNetPrice;
  assert.ok(Math.abs(net - q.totalNetPrice) < 0.015);
  assert.ok(Math.abs(q.totalNetPrice + q.totalVatAmount - q.finalPrice) < 0.015, 'net + VAT = what is paid');
  const plain = quote();
  assert.ok(q.accommodationNetPrice < plain.accommodationNetPrice && q.optionsNetPrice < plain.optionsNetPrice, 'each family drops');
  const ratio = (plain.accommodationNetPrice - q.accommodationNetPrice) / (plain.optionsNetPrice - q.optionsNetPrice);
  assert.ok(Math.abs(ratio - 2) < 0.05, 'in proportion to the amounts (200 vs 100)');
  const { allocateDiscount } = require('../domains/pricing/utils/pricing/discounts');
  const split = allocateDiscount({ discount: { target: 'all', amount: 100.01 }, accommodation: 200, lines: [{ ref: 'o0', totalCents: 4000 }, { ref: 'o1', totalCents: 6000 }] });
  assert.equal(split.discountCents, 10001);
  assert.equal((20000 - Math.round(split.accommodation * 100)) + split.lines.reduce((sum, l) => sum + l.shareCents, 0), 10001, 'shares sum to the cent');
});

test('rule 6 — the schedule follows the net finalPrice: what is asked before arrival drops by the discount', () => {
  const plain = quote();
  const q = quote(discount('amount', 30));
  const asked = (x) => x.depositAmount + x.balanceAmount + x.complementAmount;
  assert.equal(Math.round((asked(plain) - asked(q)) * 100), 3000);
});

test('rule 8 — no stay discount on a platform sale: the quote refuses it and the price is the platform\'s', () => {
  const platformQuote = (extra = {}) => quote({ platform: 'Booking.com', platformGrossAmount: 280, ...extra });
  const plain = platformQuote();
  const q = platformQuote(discount('percent', 10));
  assert.equal(q.stayDiscountError.code, 'STAY_DISCOUNT_PLATFORM');
  assert.equal(q.finalPrice, plain.finalPrice);
  assert.ok(!('stayDiscount' in q));
  assert.equal(q.platformSale, true);
});

test('rule 9 — the label is free text of 60 characters at most; « Réduction » when empty, the rate appended in percent mode', () => {
  assert.equal(quote(discount('amount', 20)).stayDiscount.displayLabel, 'Réduction');
  assert.equal(quote(discount('amount', 20, '   ')).stayDiscount.label, null);
  assert.equal(quote(discount('percent', 10, 'Remise fidélité')).stayDiscount.displayLabel, 'Remise fidélité (10 %)');
  assert.equal(quote(discount('amount', 20, 'x'.repeat(80))).stayDiscount.label.length, 60);
  assert.equal(validateStayFinance({ stayDiscountLabel: 'x'.repeat(60) }), null);
  const tooLong = validateStayFinance({ stayDiscountLabel: 'x'.repeat(61) });
  assert.equal(tooLong, 'STAY_DISCOUNT_LABEL_TOO_LONG');
  assert.match(financeErrorBody(tooLong).error, /60 caractères/);
  assert.equal(labels('fr').stayDiscount({ mode: 'percent', value: 10, label: '' }), 'Réduction (10 %)');
  assert.equal(labels('en').stayDiscount({ mode: 'percent', value: 7.5, label: '' }), 'Discount (7.5%)');
  assert.equal(labels('en').stayDiscount({ mode: 'amount', value: 20, label: 'Loyalty' }), 'Loyalty');
});

test('rule 10 — the summary line reads words and figure from the quote: displayLabel and amount', () => {
  const s = quote(discount('percent', 10, 'Remise fidélité')).stayDiscount;
  assert.deepEqual([s.displayLabel, s.amount], ['Remise fidélité (10 %)', 30]);
});

// The devis row the PDF prints: rows as sold, the stored finalPrice net of the discount.
const SETTINGS = { companyName: 'Domaine', vatRate: 10, quoteValidityDays: 30 };
function devisOf(q, overrides = {}) {
  return {
    kind: 'devis', devisStatus: 'sent', devisNumber: '2026-12-001', createdAt: todayIso(), validUntil: addDaysToIsoDate(todayIso(), 30),
    startDate: START, endDate: END, checkInTime: '16:00', checkOutTime: '10:00',
    adults: 2, children: 0, teens: 0, babies: 0, platform: 'direct',
    totalPrice: 200, customPrice: null, discountPercent: 0, finalPrice: q.finalPrice,
    touristTaxTotal: 0, depositAmount: 0, depositDueDate: null, balanceAmount: q.finalPrice, balanceDueDate: addDaysToIsoDate(START, -10),
    cautionAmount: 0, property: { id: 1, name: 'Gite' }, client: { firstName: 'Jo', lastName: 'Ng' },
    options: [
      { optionId: optionA, title: 'Option A', quantity: 1, totalPrice: 40, offered: 0 },
      { optionId: optionB, title: 'Option B', quantity: 1, totalPrice: 60, offered: 0 },
    ],
    resources: [],
    nights: [{ date: START, price: 100, seasonLabel: 'Standard', pricingMode: 'night' }, { date: addDaysToIsoDate(START, 1), price: 100, seasonLabel: 'Standard', pricingMode: 'night' }],
    ...overrides,
  };
}

test('rule 11 — the PDF totals block: sub-totals before the discount, the discount last before TOTAL TTC, the summary prints the same total', async () => {
  const q = quote(discount('percent', 10, 'Remise fidélité'));
  const summary = [];
  const totals = [];
  const buffer = await generateDevisPdf(devisOf(q, { __trace: (e) => summary.push(e), __traceTotals: (t) => totals.push(...t) }), SETTINGS, q);
  assert.equal(buffer.subarray(0, 4).toString(), '%PDF');
  const L = labels('fr');
  assert.deepEqual(totals.map((line) => line.label), [L.subtotalHt, L.subtotalTtc, 'Remise fidélité (10 %)', L.grandTotal]);
  const byLabel = Object.fromEntries(totals.map((line) => [line.label, line.amount]));
  assert.equal(byLabel[L.subtotalTtc], 300, 'the rows are the lines as sold');
  assert.equal(byLabel['Remise fidélité (10 %)'], -30);
  assert.equal(byLabel[L.grandTotal], 270, 'TOTAL TTC = rows + tax − discount');
  assert.equal(summary[0].total, 270, 'page 1 prints the same figure');
  assert.equal(summary[0].stayDiscount, 30);
  assert.equal(summary[0].rows.reduce((sum, row) => sum + row.amount, 0), 300);
});

test('rule 11 — the same line, placed and labelled alike, in English; a devis without a discount prints none', async () => {
  const q = quote(discount('amount', 25));
  const totals = [];
  await generateDevisPdf(devisOf(q, { pdfLanguage: 'en', __traceTotals: (t) => totals.push(...t) }), SETTINGS, q);
  const L = labels('en');
  assert.deepEqual(totals.map((line) => line.label), [L.subtotalHt, L.subtotalTtc, 'Discount', L.grandTotal]);
  assert.equal(totals.at(-1).amount, 275);
  const plain = quote();
  const none = [];
  await generateDevisPdf(devisOf(plain, { __traceTotals: (t) => none.push(...t) }), SETTINGS, plain);
  assert.deepEqual(none.map((line) => line.label), [labels('fr').subtotalHt, labels('fr').subtotalTtc, labels('fr').grandTotal]);
});

test('rule 11 — a quote that is not the stored devis prints the stored rows and subtracts nothing twice', async () => {
  const q = quote(discount('percent', 10));
  const totals = [];
  await generateDevisPdf(devisOf(q, { finalPrice: 999, __traceTotals: (t) => totals.push(...t) }), SETTINGS, q);
  assert.ok(!totals.some((line) => line.amount < 0));
});

test('rule 12 — the three columns are written, read back and carried by the devis row', () => {
  const columns = db.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
  for (const name of ['stayDiscountMode', 'stayDiscountValue', 'stayDiscountLabel']) assert.ok(columns.includes(name), name);
  const stored = stayDiscountFields({ stayDiscountMode: 'amount', stayDiscountValue: '150', stayDiscountLabel: ' Geste ' });
  assert.deepEqual(stored, { stayDiscountMode: 'amount', stayDiscountValue: 150, stayDiscountLabel: 'Geste' });
  assert.deepEqual(stayDiscountOf({ ...stored }), { mode: 'amount', value: 150, label: 'Geste' });
  const source = require('fs').readFileSync(require('path').join(__dirname, '..', 'domains', 'devis', 'models', 'devisConversionModel.js'), 'utf8');
  assert.match(source, /stayDiscountMode: sourceRow\.stayDiscountMode/, 'the conversion carries the discount to the reservation (and back)');
});

test('rule 13 — money already received: the discount may take the total under it; the fiche shows the over-collection as today', () => {
  const q = quote({ depositPaid: true, depositAmount: 250, ...discount('amount', 150) });
  assert.equal(q.finalPrice, 150);
  assert.ok(Number(q.overCollectedTtc) >= 0);
  assert.ok(!('stayDiscountError' in q), 'a discount under what was collected is not refused');
});

test('rule 14 — a stay with the legacy « Réduction (%) » keeps its price; both coexist, the accommodation percentage first', () => {
  const legacy = quote({ discountPercent: 10 });
  assert.equal(legacy.finalPrice, 280);
  assert.ok(!('stayDiscount' in legacy));
  const both = quote({ discountPercent: 10, ...discount('amount', 30) });
  assert.equal(both.finalPrice, 250);
  assert.equal(both.discountPercent, 10);
  assert.equal(both.discountAmount, legacy.discountAmount);
});

test('rule 15 — setting, changing or removing the discount is a line of the history: « 10 % → 150,00 € »', () => {
  const text = (request) => stayDiscountHistoryText(request);
  assert.equal(text({ mode: 'percent', value: 10 }), '10 %');
  assert.equal(text({ mode: 'amount', value: 150 }), '150,00 €');
  assert.equal(text({ mode: 'amount', value: 150, label: 'Geste' }), '150,00 € (Geste)');
  assert.equal(text(null), null);
  const snapshot = (q) => buildAuditSnapshotFromPayload({ propertyId, clientId: 1 }, q);
  assert.equal(snapshot(quote(discount('percent', 10))).stayDiscount, '10 %');
  assert.equal(snapshot(quote()).stayDiscount, null);
  const { HISTORY_FIELD_LABELS } = require('../domains/reservations/utils/reservationAudit');
  assert.equal(HISTORY_FIELD_LABELS.stayDiscount, 'Réduction sur le séjour');
});

test('rule 16 — an expired devis re-prices the lines: the percentage re-applies to the new base, an amount stays and is refused when it exceeds it', () => {
  const before = quote(discount('percent', 10));
  const cheaper = (extra) => quote({ selectedOptions: [{ optionId: optionA, quantity: 1 }], ...extra });
  const after = cheaper(discount('percent', 10));
  assert.equal(before.stayDiscount.amount, 30);
  assert.equal(after.stayDiscount.amount, 24, '10 % of the new base (200 + 40)');
  const amount = cheaper(discount('amount', 240));
  assert.equal(amount.stayDiscount.amount, 240);
  const tooMuch = cheaper(discount('amount', 241));
  assert.equal(tooMuch.stayDiscountError.code, 'STAY_DISCOUNT_ABOVE_BASE');
  assert.equal(tooMuch.stayDiscountError.message, 'Au plus 240,00 €, le montant du séjour hors taxe de séjour');
});

// The devis model writes the three columns, keeps them across a save that does not speak of them, journals the change and hands them to the reservation.
const devisRows = devisModel.buildModel(db);
const clientId = Number(db.prepare("INSERT INTO clients (firstName, lastName) VALUES ('Jo', 'Ng')").run().lastInsertRowid);
const devisBody = (extra = {}) => ({
  propertyId, clientId, startDate: START, endDate: END, adults: 2,
  selectedOptions: [{ optionId: optionA, quantity: 1 }, { optionId: optionB, quantity: 1 }], ...extra,
});
const storedRow = (id) => db.prepare('SELECT stayDiscountMode, stayDiscountValue, stayDiscountLabel, finalPrice FROM reservations WHERE id = ?').get(id);

test('rules 1, 5, 12, 15, 16 — a devis stores its stay discount, keeps it on a save that is silent about it, refuses a value above the base and journals the change', () => {
  const created = devisRows.create(devisBody({ stayDiscountMode: 'percent', stayDiscountValue: 10, stayDiscountLabel: 'Remise fidélité' }));
  assert.equal(created.ok, true);
  const id = created.data.id;
  assert.deepEqual(storedRow(id), { stayDiscountMode: 'percent', stayDiscountValue: 10, stayDiscountLabel: 'Remise fidélité', finalPrice: 270 });

  const silent = devisRows.update(id, devisBody());
  assert.equal(silent.ok, true);
  assert.deepEqual(storedRow(id), { stayDiscountMode: 'percent', stayDiscountValue: 10, stayDiscountLabel: 'Remise fidélité', finalPrice: 270 }, 'a body that does not speak of the discount leaves it in force');

  const refused = devisRows.update(id, devisBody({ stayDiscountMode: 'amount', stayDiscountValue: 400 }));
  assert.equal(refused.status, 400);
  assert.equal(refused.code, 'STAY_DISCOUNT_ABOVE_BASE');
  assert.equal(storedRow(id).stayDiscountMode, 'percent', 'a refused value is never saved');

  assert.equal(devisRows.update(id, devisBody({ stayDiscountMode: 'amount', stayDiscountValue: 150, stayDiscountLabel: '' })).ok, true);
  assert.deepEqual(storedRow(id), { stayDiscountMode: 'amount', stayDiscountValue: 150, stayDiscountLabel: null, finalPrice: 150 });
  const history = devisRows.getHistory(id);
  const line = history.flatMap((entry) => entry.changes || []).find((change) => change.field === 'stayDiscount' && change.toText === '150,00\u00a0€');
  assert.ok(line, 'the history says « Réduction sur le séjour »');
  assert.equal(line.label, 'Réduction sur le séjour');
  assert.equal(line.fromText, '10\u00a0% (Remise fidélité)');

  assert.equal(devisRows.update(id, devisBody({ stayDiscountMode: 'amount', stayDiscountValue: '' })).ok, true);
  assert.deepEqual(storedRow(id), { stayDiscountMode: null, stayDiscountValue: null, stayDiscountLabel: null, finalPrice: 300 });
});

test('rule 12 — accepting the devis carries the discount to the reservation, whose price is the same', () => {
  const created = devisRows.create(devisBody({ stayDiscountMode: 'percent', stayDiscountValue: 20, stayDiscountLabel: 'Geste' }));
  const converted = devisRows.convertToReservation(created.data.id, { allowConflict: true });
  assert.ok(converted.data.success);
  assert.deepEqual(storedRow(converted.data.reservationId), { stayDiscountMode: 'percent', stayDiscountValue: 20, stayDiscountLabel: 'Geste', finalPrice: 240 });
});

// ---- Review fixes (2026-12-09): the base keeps what was paid, the discount and its shares are stored, the PDF never prints a gross total, a platform stay sheds it ----
const controller = require('../domains/reservations/controllers/reservationsController');
const { storedStayDiscount } = require('../domains/pricing/utils/stayDiscountStored');
const extraSale = require('../domains/reservations/utils/extraSale');
const { buildStoredSummary } = require('../domains/reservations/utils/storedSummary');
const vatRegimeModel = require('../domains/finance/models/vatRegimeModel');

const respond = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
const ADMIN = { role: 'admin' };
let week = 0;
function fiche(extra = {}, property = propertyId, options = [{ optionId: optionA, quantity: 1 }, { optionId: optionB, quantity: 1 }]) {
  week += 1;
  const start = addDaysToIsoDate(todayIso(), 200 + 7 * week);
  const body = {
    propertyId: property, clientId, startDate: start, endDate: addDaysToIsoDate(start, 2), adults: 2, children: 0, platform: 'direct',
    checkInTime: '16:00', checkOutTime: '10:00', options, forceMinNights: true, forceChangeover: true, forceMaxNights: true, ...extra,
  };
  const res = respond();
  controller.create({ body, user: ADMIN }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return { id: Number(res.body.id), body };
}
function save(stay, over = {}) {
  stay.body = { ...stay.body, ...over };
  const res = respond();
  controller.update({ params: { id: stay.id }, body: stay.body, user: ADMIN }, res);
  return res;
}
const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const mark = (id, body) => { const res = respond(); controller.updatePayment({ params: { id }, body, user: ADMIN }, res); return res; };

test('rule 2 — money received on a line never shrinks the base: the percent keeps its amount, a stored amount is still accepted, a notes-only save succeeds', () => {
  const stay = fiche({ stayDiscountMode: 'amount', stayDiscountValue: 250 });
  assert.equal(rowOf(stay.id).finalPrice, 50);
  const withDiscount = fiche({ stayDiscountMode: 'percent', stayDiscountValue: 10 });
  const before = rowOf(withDiscount.id);
  assert.equal(before.stayDiscountAmount, 30);
  assert.equal(mark(withDiscount.id, { balancePaid: true, balancePaidDate: todayIso() }).statusCode, 200);
  const facts = require('../domains/reservations/ports/stayRepository').create(db).lineFacts(withDiscount.id);
  assert.ok(Object.values(facts).some((fact) => fact.settledCents > 0), 'the payment reached the option lines');
  const resave = save(withDiscount, { notes: 'Arrivée tardive' });
  assert.equal(resave.statusCode, 200, JSON.stringify(resave.body));
  assert.equal(rowOf(withDiscount.id).stayDiscountAmount, 30, 'the percent amount is unchanged once an option line has received money');
  assert.equal(rowOf(withDiscount.id).finalPrice, 270);
  // The amount of 250 covers more than the unpaid lines: with the base kept whole it is still accepted after the payment.
  const paidAmount = fiche({ stayDiscountMode: 'amount', stayDiscountValue: 280 });
  assert.equal(mark(paidAmount.id, { balancePaid: true, balancePaidDate: todayIso() }).statusCode, 200);
  assert.equal(save(paidAmount, { notes: 'Note' }).statusCode, 200, 'every later save of the fiche still succeeds');
  assert.equal(rowOf(paidAmount.id).stayDiscountAmount, 280);
});

const propertyBig = 9303;
db.prepare("INSERT INTO properties (id, name) VALUES (?, 'Remise grosse')").run(propertyBig);
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 50)").run(propertyBig);
const optionBig = Number(insertOption.run('Option C', 400).lastInsertRowid);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyBig, optionBig);
const bigStay = (extra = {}) => fiche({ stayDiscountMode: 'amount', stayDiscountValue: 300, ...extra }, propertyBig, [{ optionId: optionBig, quantity: 1 }]);

test('rules 7, 17 — the amount and its shares are stored; « Hébergement » takes its own share, one negative entry takes the others, the lines add up to finalPrice', () => {
  const stay = bigStay();
  const row = rowOf(stay.id);
  assert.equal(row.finalPrice, 200, '100 € of lodging + 400 € of options − 300 €');
  assert.equal(row.stayDiscountAmount, 300);
  assert.deepEqual(JSON.parse(row.stayDiscountShares), { accommodation: 60, options: 240, resources: 0 });
  assert.equal(JSON.parse(row.stayDiscountShares).accommodation + JSON.parse(row.stayDiscountShares).options, row.stayDiscountAmount, 'the shares sum to the amount');
  assert.equal(storedStayDiscount(row).extrasCents, 24000);
  const stayLine = db.prepare("SELECT totalCents FROM reservation_stay_lines WHERE reservationId = ? AND kind = 'accommodation'").get(stay.id);
  assert.equal(stayLine.totalCents, 4000, 'lodging 100 € − its own 60 € share: the options\' share never lands on it');
  assert.equal(db.prepare('SELECT totalPrice FROM reservation_options WHERE reservationId = ?').get(stay.id).totalPrice, 400, 'an option line keeps its sold price');
  const detail = extraSale.saleDetailOf(stay.id);
  const entries = detail.lines.filter((line) => line.kind === 'stayDiscount');
  assert.equal(entries.length, 1);
  assert.deepEqual([entries[0].label, entries[0].totalCents], ['Réduction', -24000], 'the display label, the options\' and resources\' shares');
  assert.equal(detail.lines.reduce((sum, line) => sum + line.totalCents, 0), 20000, 'Σ lines = finalPrice');
  assert.equal(detail.totals.totalCents, 20000);
  assert.equal(detail.totals.settledCents, 0);
  // A save that does not speak of the discount keeps the same money.
  assert.equal(save(stay, { notes: 'x' }).statusCode, 200);
  assert.deepEqual([rowOf(stay.id).stayDiscountAmount, rowOf(stay.id).stayDiscountShares], [row.stayDiscountAmount, row.stayDiscountShares]);
  // Removing the discount clears both columns and puts the whole lodging back.
  assert.equal(save(stay, { stayDiscountMode: 'amount', stayDiscountValue: '' }).statusCode, 200);
  const cleared = rowOf(stay.id);
  assert.deepEqual([cleared.stayDiscountAmount, cleared.stayDiscountShares, cleared.finalPrice], [null, null, 500]);
  assert.ok(!extraSale.saleDetailOf(stay.id).lines.some((line) => line.kind === 'stayDiscount'));
});

test('rule 17 — a stay without a discount: stored lines and sale detail are what they were', () => {
  const stay = fiche();
  const row = rowOf(stay.id);
  assert.deepEqual([row.stayDiscountAmount, row.stayDiscountShares], [null, null]);
  assert.equal(db.prepare("SELECT totalCents FROM reservation_stay_lines WHERE reservationId = ? AND kind = 'accommodation'").get(stay.id).totalCents, 20000);
  const detail = extraSale.saleDetailOf(stay.id);
  assert.deepEqual(detail.lines.map((line) => line.kind), ['accommodation', 'option', 'option']);
  assert.equal(detail.lines.reduce((sum, line) => sum + line.totalCents, 0), 30000);
});

test('rule 17 — the ledger and the refund register read the stay with its discount: the paid lines are net of their shares, the entry settles nothing', () => {
  const stay = bigStay();
  assert.equal(mark(stay.id, { balancePaid: true, balancePaidDate: todayIso() }).statusCode, 200);
  const detail = extraSale.saleDetailOf(stay.id);
  const entry = detail.lines.find((line) => line.kind === 'stayDiscount');
  assert.equal(entry.settledCents, 0);
  assert.equal(detail.lines.reduce((sum, line) => sum + line.totalCents, 0), 20000);
  const optionContrib = db.prepare('SELECT soldeContribTtc FROM reservation_options WHERE reservationId = ?').get(stay.id).soldeContribTtc;
  assert.equal(optionContrib, 160, 'the 400 € option paid for 400 − its 240 € share: the revenue booked on options');
  const accommodationContrib = rowOf(stay.id).accommodationSoldeContribTtc;
  assert.equal(accommodationContrib, 40, 'the accommodation keeps 100 − 60');
});

test('rule 11 — an expired devis re-priced: the PDF still prints the stored discount line and TOTAL TTC is the stored total', async () => {
  const stored = quote(discount('percent', 10, 'Remise fidélité'));
  const repriced = quote({ selectedOptions: [{ optionId: optionA, quantity: 1 }], ...discount('percent', 10, 'Remise fidélité') });
  assert.notEqual(repriced.finalPrice, stored.finalPrice);
  const totals = [];
  const summary = [];
  await generateDevisPdf(devisOf(stored, {
    stayDiscountMode: 'percent', stayDiscountValue: 10, stayDiscountLabel: 'Remise fidélité', stayDiscountAmount: 30,
    __traceTotals: (t) => totals.push(...t), __trace: (e) => summary.push(e),
  }), SETTINGS, repriced);
  const byLabel = Object.fromEntries(totals.map((line) => [line.label, line.amount]));
  assert.equal(byLabel['Remise fidélité (10 %)'], -30, 'the stored line prints');
  assert.equal(byLabel[labels('fr').grandTotal], 270, 'TOTAL TTC = the stored total');
  assert.equal(byLabel[labels('fr').subtotalTtc], 300);
  assert.equal(summary[0].total, 270);
});

test('rule 11 — a stored amount above the new base (the quote refuses it) or no quote at all: the stored line prints, the total is the stored one', async () => {
  const stored = quote(discount('amount', 250, 'Geste'));
  const refused = quote({ selectedOptions: [{ optionId: optionA, quantity: 1 }], ...discount('amount', 250, 'Geste') });
  assert.ok(refused.stayDiscountError, 'the replay refuses the amount against the cheaper base');
  for (const replay of [refused, null]) {
    const totals = [];
    await generateDevisPdf(devisOf(stored, { stayDiscountMode: 'amount', stayDiscountValue: 250, stayDiscountLabel: 'Geste', stayDiscountAmount: 250, __traceTotals: (t) => totals.push(...t) }), SETTINGS, replay);
    const byLabel = Object.fromEntries(totals.map((line) => [line.label, line.amount]));
    assert.equal(byLabel.Geste, -250);
    assert.equal(byLabel[labels('fr').grandTotal], 50);
  }
});

test('rule 11 — the fiche\'s stored summary prints the stored line before « Total du séjour », the rows read as sold', () => {
  const stay = bigStay();
  const row = rowOf(stay.id);
  const summary = buildStoredSummary({ row, db, vatRegime: vatRegimeModel.forRow(db, row), headline: null });
  assert.equal(summary.stayDiscount.amount, 300);
  assert.equal(summary.stayDiscount.displayLabel, 'Réduction');
  assert.equal(summary.accommodation + summary.optionsTotal - summary.stayDiscount.amount, summary.finalPrice, 'the rows minus the line = the stored total');
  const plain = rowOf(fiche().id);
  assert.ok(!('stayDiscount' in buildStoredSummary({ row: plain, db, vatRegime: vatRegimeModel.forRow(db, plain), headline: null })));
});

test('rule 8 — a stay that becomes a platform sale sheds its stored discount at the save (history line); a value typed for a platform sale is still refused', () => {
  const stay = fiche({ stayDiscountMode: 'percent', stayDiscountValue: 10 });
  assert.equal(rowOf(stay.id).stayDiscountAmount, 30);
  const platform = { platform: 'Booking.com', platformGrossAmount: 280 };
  const typed = save(stay, platform);
  assert.equal(typed.statusCode, 400, 'the body still carries the value');
  assert.equal(typed.body.code, 'STAY_DISCOUNT_PLATFORM');
  // The fiche's own body never carries it once the stay is a platform sale (control hidden); a stale client that does not speak of it is no refusal.
  const silent = { ...stay.body };
  delete silent.stayDiscountMode; delete silent.stayDiscountValue;
  const res = respond();
  controller.update({ params: { id: stay.id }, body: { ...silent, ...platform }, user: ADMIN }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const row = rowOf(stay.id);
  assert.deepEqual([row.stayDiscountMode, row.stayDiscountValue, row.stayDiscountLabel, row.stayDiscountAmount, row.stayDiscountShares], [null, null, null, null, null]);
  const history = db.prepare('SELECT changedFields FROM reservation_history WHERE reservationId = ? ORDER BY id DESC').all(stay.id)
    .flatMap((entry) => JSON.parse(entry.changedFields));
  const removed = history.find((change) => change.field === 'stayDiscount');
  assert.equal(removed.label, 'Réduction sur le séjour retirée');
  assert.equal(removed.to, 'séjour plateforme');
  assert.equal(save(stay, { ...platform, stayDiscountValue: '', stayDiscountLabel: '', notes: 'Suite' }).statusCode, 200, 'and every later save (the fiche sends the discount cleared) succeeds');
});

test('rule 8 — the fiche clears the discount fields of a platform sale it saves (the control is hidden, the old value is not sent)', () => {
  const client = require('fs').readFileSync(require('path').join(__dirname, '..', '..', '..', 'client', 'src', 'utils', 'ficheQuoteBody.js'), 'utf8');
  assert.match(client, /platformSale\s*\? \{ stayDiscountMode: 'percent', stayDiscountValue: '', stayDiscountLabel: '' \}/);
});
