// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 3 (amended 2026-12-09, D-L2-3) and tourist-tax-report-v2 rule 6 — on a platform that remits
// the tax itself, the guests added after the booking are declared on our own row: the platform's row carries the sold party only, never them twice.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, respond, NO_ACOMPTE, PLATFORM, fiche } = require('./moneyLedgerFixture');
const reportController = require('../domains/pricing/controllers/touristTaxReportController');
const { reportTotals } = require('../domains/pricing/utils/touristTaxReport');
const { quoteStoredReservation } = require('../domains/reservations/utils/storedReservationQuote');

const pad2 = (n) => String(n).padStart(2, '0');

function monthOf(id) {
  const stay = db.prepare('SELECT startDate FROM reservations WHERE id = ?').get(id);
  return String(stay.startDate).slice(0, 7);
}

// The fixture dates each stay from today (400 days ahead, a week apart): some days its two nights straddle a month end and the
// month read would split the stay. Such a stay moves two days earlier (still clear of the previous one), before anything reads it.
function remittedStay() {
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, {});
  db.prepare(`UPDATE reservations SET startDate = date(startDate, '-2 days'), endDate = date(endDate, '-2 days')
               WHERE id = ? AND substr(startDate, 1, 7) != substr(date(endDate, '-1 day'), 1, 7)`).run(stay.id);
  return stay;
}

test('rule 3 — the platform row of a remitted stay with added guests carries the sold party and its own part of the tax', (t) => {
  const stay = remittedStay();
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
  const stay = remittedStay();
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

function seedAddedOnly(t) {
  const stay = remittedStay();
  db.prepare('DELETE FROM reservations WHERE id != ?').run(stay.id);
  const before = db.prepare('SELECT * FROM reservations WHERE id = ?').get(stay.id);
  const soldAdults = Number(before.adults);
  const added = Math.round((quoteStoredReservation(db, before).touristTaxOriginalTotal / soldAdults) * 100) / 100;
  db.prepare('UPDATE reservations SET adults = ?, platformPaidAdults = ?, platformPaidGuests = ?, platformGrossAmount = ?, touristTaxAddedGuestsAmount = ?, touristTaxAddedGuestsAdults = 1, children = 2, teens = 1, babies = 1, complementPaid = 1, complementPaidDate = startDate, balancePaid = 1, balancePaidDate = startDate, touristTaxTotal = ? WHERE id = ?')
    .run(soldAdults + 1, soldAdults, soldAdults, Number(before.finalPrice) + 50, added, added, stay.id);
  const month = monthOf(stay.id);
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${Number(month.slice(0, 4)) + 1}-${month.slice(5)}-15T12:00:00`).getTime() });
  return { stay, added, month };
}

test('rule 3 — a stay declared for its added guests alone IS one stay of ours: counted in the bar, the register, the logement card and the declarations due, the platform row counting it too', (t) => {
  const { stay, added, month } = seedAddedOnly(t);

  const res = respond();
  reportController.getReport({ query: { period: 'month', month } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const ours = res.body.stays.find((r) => r.reservationId === stay.id && r.remittedBy === 'us');
  assert.ok(ours, 'our row');
  assert.equal(ours.taxAmount, added, 'the added tax, not 0');
  assert.equal(ours.exemptPersons, 0, 'no minor on our row');
  const { totals } = res.body;
  assert.equal(totals.staysCount, 1, 'one stay of ours');
  assert.equal(totals.nights, ours.nightsCount, 'its nights count');
  assert.equal(totals.platformRemittedStaysCount, 1, 'and the platform row counts it too');
  const registerStays = res.body.nights.reduce((sum, night) => sum + night.staysCount, 0);
  assert.equal(registerStays, totals.nights, 'rule 10: the register adds up to the bar');
  const card = res.body.byProperty.find((p) => p.propertyId === NO_ACOMPTE);
  assert.equal(card.staysCount, 1, 'the logement card says one stay to declare');
  assert.equal(card.remainingAmount, added);
});

test('rule 3 — the CSV total line counts the added-only stay once, like its night lines', (t) => {
  const { month } = seedAddedOnly(t);
  const { touristTaxReportCsv } = require('../domains/pricing/utils/touristTaxReportCsv');
  const read = require('../domains/pricing/models/touristTaxReportModel').getReport({ period: 'month', month });
  const totalLine = touristTaxReportCsv(read.data, 'list').split('\n').find((l) => l.includes('Total à reverser'));
  assert.ok(totalLine, 'the total line');
  assert.ok(!/(^|;|,|")0 séjour/.test(totalLine), 'no « 0 séjour » total against night lines');
  assert.equal(read.data.totals.staysCount, 1);
});

test('rule 3 — the declarations due line of the added-only stay holds one stay and the added tax', (t) => {
  const { added, month } = seedAddedOnly(t);
  const model = require('../domains/pricing/models/touristTaxReportModel');
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m, 5);
  const today = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-05`;
  const { lines } = model.getDeclarationsDue({ today });
  const line = lines.find((l) => l.month === month && l.propertyId === NO_ACOMPTE);
  assert.ok(line, 'the line');
  assert.equal(line.staysCount, 1);
  assert.equal(line.amount, added);
});
