// specs/tourist-tax/tourist-tax-list-readable-columns.md rules 5-6 — « Hébergement HT » of the per-logement table: each row carries
// `stayAmount` (the stay's nights, HT, without options nor supplement), none on an added-guests row, split on shared stays, and
// summed per logement by the server.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const {
  db, respond, NO_ACOMPTE, PLATFORM, S, fiche, pay, free,
} = require('./moneyLedgerFixture');
const financeModel = require('../domains/finance/models/financeModel');
const refundsModel = require('../domains/finance/models/refundsModel');
const reportController = require('../domains/finance/controllers/touristTaxReportController');
const { ourStayRow, platformStayRow, splitRows, propertyTotals } = require('../domains/pricing/utils/touristTaxReport');
const { quoteStoredReservation } = require('../domains/reservations/utils/storedReservationQuote');
const { netFirst } = require('../domains/pricing/utils/pricing/vat');
const { refreshReadViews } = require('../db/readViews');

const pad2 = (n) => String(n).padStart(2, '0');
const monthAhead = (k) => {
  const d = new Date(new Date().getFullYear(), new Date().getMonth() + k, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
};
const report = (query) => { const res = respond(); reportController.getReport({ query }, res); assert.equal(res.statusCode, 200, JSON.stringify(res.body)); return res.body; };
const START = `${monthAhead(2)}-03`;

test('rule 5 — a row of ours carries the engine\'s accommodation base, HT, never the whole quote', (t) => {
  const m = monthAhead(36);
  const stay = fiche(NO_ACOMPTE, 'direct', { startDate: `${m}-04`, endDate: `${m}-07` });
  pay(stay.id, S);
  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${monthAhead(37)}-10T12:00:00`).getTime() });

  const row = report({ period: 'month', month: m }).stays.find((r) => r.reservationId === stay.id);
  const quote = quoteStoredReservation(db, db.prepare('SELECT * FROM reservations WHERE id = ?').get(stay.id));
  const expected = Math.round(netFirst(Number(quote.stayAccommodationPaid), Number(quote.vatPercentageAccommodation || 0)).net * 100) / 100;
  assert.ok(row.stayAmount > 0);
  assert.equal(row.stayAmount, expected);
  assert.ok(row.stayAmount <= Number(quote.totalPrice));
});

test('rule 5 — a platform-remitted stay shows its accommodation too', (t) => {
  const m = monthAhead(38);
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, { startDate: `${m}-04`, endDate: `${m}-07` });
  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${monthAhead(39)}-10T12:00:00`).getTime() });

  const row = report({ period: 'month', month: m }).stays.find((r) => r.reservationId === stay.id && r.remittedBy === 'platform');
  assert.ok(row, 'the platform row');
  assert.ok(row.stayAmount > 0);
});

test('rule 5 — no amount on a row of added guests nor on a « no guest added » row', () => {
  const base = { reservationId: 1, startDate: START, nightsCount: 2, adults: 0, taxAmount: 3 };
  assert.equal(ourStayRow({ ...base, addedGuestsRow: true, accommodationAmount: 0 }).stayAmount, null);
  assert.equal(ourStayRow({ ...base, addedGuestsRow: true, noGuestAdded: true, accommodationAmount: 0 }).stayAmount, null);
  assert.equal(ourStayRow({ ...base, stayAmount: 301.456, accommodationAmount: 0 }).stayAmount, 301.46);
  assert.equal(platformStayRow({ ...base }).stayAmount, null);
});

test('rule 5 — a stay split per logement shares its amount to the cent', () => {
  const row = ourStayRow({ reservationId: 1, propertyId: 1, startDate: START, nightsCount: 2, adults: 3, taxAmount: 6, stayAmount: 100.01, accommodationAmount: 0 });
  const parts = [{ propertyId: 1, propertyName: 'A', share: 1, adults: 1 }, { propertyId: 2, propertyName: 'B', share: 2, adults: 2 }];
  const rows = splitRows(row, parts);
  assert.equal(Math.round(rows.reduce((t, r) => t + r.stayAmount * 100, 0)), 10001);
  assert.deepEqual(splitRows({ ...row, stayAmount: null }, parts).map((r) => r.stayAmount), [null, null]);
});

test('rule 6 — byProperty sums the amounts of our rows only: a platform-remitted stay and an added-guests row count nothing', () => {
  const ours = (propertyId, stayAmount) => ourStayRow({ reservationId: propertyId * 100 + stayAmount, propertyId, propertyName: `P${propertyId}`, startDate: START, nightsCount: 2, adults: 2, taxAmount: 2, stayAmount, accommodationAmount: 0 });
  const added = ourStayRow({ reservationId: 9, propertyId: 1, propertyName: 'P1', startDate: START, nightsCount: 2, adults: 0, taxAmount: 1, addedGuestsRow: true, accommodationAmount: 0 });
  const platform = platformStayRow({ reservationId: 50, propertyId: 1, propertyName: 'P1', startDate: START, nightsCount: 2, adults: 2, taxAmount: 2, stayAmount: 80.1 });
  const byProperty = propertyTotals([ours(1, 120.2), ours(2, 50), added], [platform]);
  assert.deepEqual(byProperty.map((p) => p.stayAmount), [120.2, 50]);
});

test('rule 5 — an option sold with the stay never enters its accommodation', () => {
  const plain = fiche(NO_ACOMPTE, 'direct');
  const withOption = fiche(NO_ACOMPTE, 'direct', { customOptions: [free(100, 'Panier')] });
  const quoteOf = (id) => quoteStoredReservation(db, db.prepare('SELECT * FROM reservations WHERE id = ?').get(id));
  const a = quoteOf(plain.id);
  const b = quoteOf(withOption.id);
  assert.ok(Number(b.optionsTotal) >= 100, 'the option is sold');
  assert.ok(Math.abs(Number(b.finalPrice) - Number(a.finalPrice) - 100) < 0.01, 'same nights, the option on top');
  assert.equal(b.stayAccommodationPaid, a.stayAccommodationPaid);
});

test('rule 5 — the tax a reversing platform paid is never part of the accommodation (review 2026-12-14)', () => {
  const withBox = fiche(NO_ACOMPTE, PLATFORM.reversed, { platformGrossAmount: 300, platformTouristTaxAmount: 12 });
  const quote = quoteStoredReservation(db, db.prepare('SELECT * FROM reservations WHERE id = ?').get(withBox.id));
  // The percentage base keeps that tax (tourist-tax-matches-the-office-calculation rule 4); the stay amount does not.
  assert.equal(Math.round((quote.touristTaxBaseBeforeDeduction - quote.stayAccommodationPaid) * 100), 1200);
});

test('edge case — a refunded night takes its share of the accommodation out, like the tax', () => {
  const mem = new Database(':memory:');
  mem.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  refreshReadViews(mem);
  mem.prepare('INSERT INTO app_settings (id, vatRate) VALUES (1, 10)').run();
  mem.prepare(`INSERT INTO properties (id, name, touristTaxPerDayPerPerson, touristTaxMode, basePriceIncludedGuests, extraGuestPrice)
               VALUES (1, 'Gîte', 2.20, 'per_day_per_person', 0, 0)`).run();
  mem.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Durand')").run();
  const now = new Date();
  const ym = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
  mem.prepare(`INSERT INTO reservations (id, kind, clientId, propertyId, startDate, endDate, platform, adults,
                 touristTaxRate, touristTaxTotal, finalPrice, totalPrice, balanceAmount, balancePaid, balancePaidDate)
               VALUES (1, 'reservation', 1, 1, ?, ?, 'direct', 2, 2.20, 13.20, 300, 300, 313.20, 1, ?)`)
    .run(`${ym}-12`, `${ym}-15`, `${ym}-14`);
  const model = financeModel.buildModel(mem);
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const window = { start: `${ym}-01`, endExclusive: `${next.getFullYear()}-${pad2(next.getMonth() + 1)}-01` };
  const rowOfStay = () => model.getTouristTaxRows(window).find((r) => r.reservationId === 1 && !r.addedGuestsRow);
  const before = rowOfStay().stayAmount;
  assert.ok(before > 0);
  refundsModel.createModel(mem).create(1, {
    refundDate: `${ym}-16`, method: 'transfer', reason: 'Départ anticipé', totalTtc: 4.4,
    lines: [{ lineKey: 'touristTax', label: 'Taxe de séjour', bucket: 'touristTax', quantity: 1, unitPrice: 4.4, amountTtc: 4.4, vatRate: 0 }],
  });
  const after = rowOfStay();
  assert.equal(after.nightsCount, 2);
  assert.equal(after.stayAmount, Math.round(before * 2 / 3 * 100) / 100);
});

test('rule 7 — the percentage columns are the logement\'s own: one taxed on a percentage, the other not', () => {
  const row = (propertyId, nightPricePerOccupantHt) => ourStayRow({ reservationId: propertyId, propertyId, propertyName: `P${propertyId}`, startDate: START, nightsCount: 1, adults: 1, taxAmount: 1, stayAmount: 10, accommodationAmount: 10, nightPricePerOccupantHt });
  const byProperty = propertyTotals([row(1, null), row(2, 74.36)], []);
  assert.deepEqual(byProperty.map((p) => p.percentageBase), [false, true]);
});
