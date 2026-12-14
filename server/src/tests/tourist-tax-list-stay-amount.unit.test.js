// specs/tourist-tax/tourist-tax-list-readable-columns.md rules 5-6 — « Hébergement HT » of the per-logement table: each row carries
// `stayAmount` (the stay's nights, HT, without options nor supplement), none on an added-guests row, split on shared stays, and
// summed per logement by the server.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, respond, NO_ACOMPTE, PLATFORM, S, fiche, pay,
} = require('./moneyLedgerFixture');
const reportController = require('../controllers/touristTaxReportController');
const { ourStayRow, platformStayRow, splitRows, propertyTotals } = require('../utils/touristTaxReport');
const { quoteStoredReservation } = require('../utils/storedReservationQuote');
const { netFirst } = require('../utils/pricing/vat');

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
  const expected = Math.round(netFirst(Number(quote.touristTaxBaseBeforeDeduction), Number(quote.vatPercentageAccommodation || 0)).net * 100) / 100;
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

test('rule 6 — byProperty sums the amounts of the logement\'s rows, platform stays included, added-guests rows counting nothing', () => {
  const ours = (propertyId, stayAmount) => ourStayRow({ reservationId: propertyId * 100 + stayAmount, propertyId, propertyName: `P${propertyId}`, startDate: START, nightsCount: 2, adults: 2, taxAmount: 2, stayAmount, accommodationAmount: 0 });
  const added = ourStayRow({ reservationId: 9, propertyId: 1, propertyName: 'P1', startDate: START, nightsCount: 2, adults: 0, taxAmount: 1, addedGuestsRow: true, accommodationAmount: 0 });
  const platform = platformStayRow({ reservationId: 50, propertyId: 1, propertyName: 'P1', startDate: START, nightsCount: 2, adults: 2, taxAmount: 2, stayAmount: 80.1 });
  const byProperty = propertyTotals([ours(1, 120.2), ours(2, 50), added], [platform]);
  assert.deepEqual(byProperty.map((p) => p.stayAmount), [200.3, 50]);
});
