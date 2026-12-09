// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 3 (amended 2026-12-09, D-L2-3) and tourist-tax-report-v2 rule 6 — on a platform that remits
// the tax itself, the guests added after the booking are declared on our own row: the platform's row carries the sold party only, never them twice.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, respond, NO_ACOMPTE, PLATFORM, fiche } = require('./moneyLedgerFixture');
const reportController = require('../controllers/touristTaxReportController');
const { reportTotals } = require('../utils/touristTaxReport');
const { quoteStoredReservation } = require('../utils/storedReservationQuote');

const pad2 = (n) => String(n).padStart(2, '0');

function monthOf(id) {
  const stay = db.prepare('SELECT endDate FROM reservations WHERE id = ?').get(id);
  return String(stay.endDate).slice(0, 7);
}

test('rule 3 — the platform row of a remitted stay with added guests carries the sold party and its own part of the tax', (t) => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, {});
  const before = db.prepare('SELECT * FROM reservations WHERE id = ?').get(stay.id);
  const soldAdults = Number(before.adults);
  const whole = quoteStoredReservation(db, before).touristTaxOriginalTotal;
  const perAdult = whole / soldAdults;
  const added = Math.round(perAdult * 100) / 100;
  db.prepare('UPDATE reservations SET adults = ?, platformPaidAdults = ?, touristTaxAddedGuestsAmount = ?, touristTaxAddedGuestsAdults = 1, touristTaxTotal = ? WHERE id = ?')
    .run(soldAdults + 1, soldAdults, added, added, stay.id);
  const month = monthOf(stay.id);
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${Number(month.slice(0, 4)) + 1}-${month.slice(5)}-15T12:00:00`).getTime() });

  const res = respond();
  reportController.getReport({ query: { period: 'month', month } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const row = res.body.stays.find((r) => r.reservationId === stay.id && r.remittedBy === 'platform');
  assert.ok(row, 'the platform row');
  assert.equal(row.taxedPersons, soldAdults, 'the sold adults, not the added one again');
  const live = quoteStoredReservation(db, db.prepare('SELECT * FROM reservations WHERE id = ?').get(stay.id));
  assert.equal(row.taxAmount, Math.round((live.touristTaxOriginalTotal - added) * 100) / 100, 'the estimate minus the added tax');
});

test('rule 3 — minors and babies of a remitted stay are on the platform row only, never on our added-guests declaration row', (t) => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, {});
  const before = db.prepare('SELECT * FROM reservations WHERE id = ?').get(stay.id);
  const soldAdults = Number(before.adults);
  const added = Math.round((quoteStoredReservation(db, before).touristTaxOriginalTotal / soldAdults) * 100) / 100;
  const gross = Number(before.finalPrice) + 50;
  db.prepare('UPDATE reservations SET adults = ?, platformPaidAdults = ?, platformPaidGuests = ?, platformGrossAmount = ?, touristTaxAddedGuestsAmount = ?, touristTaxAddedGuestsAdults = 1, children = 2, teens = 1, babies = 1, complementPaid = 1, complementPaidDate = startDate, touristTaxTotal = ? WHERE id = ?')
    .run(soldAdults + 1, soldAdults, soldAdults, gross, added, added, stay.id);
  const month = monthOf(stay.id);
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${Number(month.slice(0, 4)) + 1}-${month.slice(5)}-15T12:00:00`).getTime() });

  const res = respond();
  reportController.getReport({ query: { period: 'month', month } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const ours = res.body.stays.find((r) => r.reservationId === stay.id && r.remittedBy === 'us');
  const theirs = res.body.stays.find((r) => r.reservationId === stay.id && r.remittedBy === 'platform');
  assert.ok(ours && theirs, 'both rows');
  assert.equal(ours.taxedPersons, 1, 'the added adult');
  assert.equal(ours.exemptPersons, 0, 'no minor, no baby on the added guests row');
  assert.equal(theirs.taxedPersons, soldAdults);
  assert.equal(theirs.exemptPersons, 4, 'children 2 + teen 1 + baby 1');
  assert.equal(ours.persons + theirs.persons, soldAdults + 1 + 4, 'nobody counted twice');
  assert.equal(ours.exemptPersonNights, 0);
  const ourNights = res.body.nights.reduce((sum, n) => sum + (n.exemptPersons || 0), 0);
  const theirNights = theirs.exemptPersonNights;
  assert.ok(ourNights <= theirNights, 'the nights register counts the minors once');
});

test('rule 3 — a stay declared for its added guests alone adds its tax to the bar but is no stay of ours and adds no night; its row carries the real added tax', (t) => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, {});
  const before = db.prepare('SELECT * FROM reservations WHERE id = ?').get(stay.id);
  const soldAdults = Number(before.adults);
  const added = Math.round((quoteStoredReservation(db, before).touristTaxOriginalTotal / soldAdults) * 100) / 100;
  db.prepare('UPDATE reservations SET adults = ?, platformPaidAdults = ?, platformPaidGuests = ?, platformGrossAmount = ?, touristTaxAddedGuestsAmount = ?, touristTaxAddedGuestsAdults = 1, children = 2, teens = 1, babies = 1, complementPaid = 1, complementPaidDate = startDate, touristTaxTotal = ? WHERE id = ?')
    .run(soldAdults + 1, soldAdults, soldAdults, Number(before.finalPrice) + 50, added, added, stay.id);
  const month = monthOf(stay.id);
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${Number(month.slice(0, 4)) + 1}-${month.slice(5)}-15T12:00:00`).getTime() });

  const res = respond();
  reportController.getReport({ query: { period: 'month', month } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const ours = res.body.stays.find((r) => r.reservationId === stay.id && r.remittedBy === 'us');
  assert.ok(ours, 'our row');
  assert.equal(ours.addedOnly, true);
  assert.equal(ours.taxAmount, added, 'the added tax, not 0');
  const platformRow = res.body.stays.find((r) => r.reservationId === stay.id && r.remittedBy === 'platform');
  const totals = reportTotals([ours], [platformRow]);
  assert.equal(totals.amount, added);
  assert.equal(totals.staysCount, 0, 'not a stay of ours');
  assert.equal(totals.nights, 0, 'no night of ours');
  assert.equal(totals.platformRemittedStaysCount, 1);
});
