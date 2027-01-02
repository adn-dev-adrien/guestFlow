process.env.TZ = 'Europe/Paris'; // the zone the server declares at boot (shared/serverTimezone.js)
const test = require('node:test');
const assert = require('node:assert/strict');

// specs/pricing/booking-pace-readability.md rule 10 — the stays of a month, this year and a year earlier.
const { freshDb, insert } = require('./financeDashboardFixture');
const bookingPaceModel = require('../domains/finance/models/bookingPaceModel');
const pace = require('../domains/finance/utils/bookingPace');

const TODAY = '2027-01-02'; // date-literal-ok: pure inputs
let nextId = 1;
const stay = (o) => ({
  id: nextId++, propertyId: 1, clientName: 'Nora Petit', platform: 'Airbnb', totalSejour: 300, amountMissing: false,
  bookedOn: '2026-12-01', cancelledOn: null, startDate: '2027-05-10', endDate: '2027-05-13', ...o, // date-literal-ok: pure inputs
});
const build = (stays, extra = {}) => pace.buildMonthStays({
  stays, month: '2027-05', today: TODAY, metric: 'nights', coverageMonth: '2025-06', endMonth: 9, bookingTrustedFrom: '2026-04-10', ...extra, // date-literal-ok: pure inputs
});
const names = (list) => list.rows.map((r) => r.clientName);

const crossing = () => stay({ clientName: 'Sarah Colin', startDate: '2027-04-30', endDate: '2027-05-03', totalSejour: 780, bookedOn: '2026-12-02' }); // date-literal-ok: pure inputs

test('nights and CA: every stay with a night in the month, sorted by arrival, whole total, the nights of this month', () => {
  const stays = [stay(), crossing(), stay({ clientName: 'Parti le 1er', startDate: '2027-04-28', endDate: '2027-05-01' })]; // date-literal-ok: pure inputs
  for (const metric of ['nights', 'revenue']) {
    const { thisYear } = build(stays, { metric });
    assert.deepEqual(names(thisYear), ['Sarah Colin', 'Nora Petit']);
    assert.deepEqual(thisYear.rows.map((r) => r.nightsLabel), ['2 de ses 3 nuits ce mois-ci', '3 nuits']);
    assert.deepEqual([thisYear.countLabel, thisYear.total, thisYear.emptyText], ['2 séjours', 1080, null]);
    assert.equal(thisYear.rows[0].datesLabel, '30 avr. → 3 mai');
  }
  assert.deepEqual(names(build(stays, { month: '2027-04' }).thisYear), ['Parti le 1er', 'Sarah Colin']);
});

test('reservations: the arrivals of the month only', () => {
  const { thisYear } = build([stay(), crossing()], { metric: 'reservations' });
  assert.deepEqual(names(thisYear), ['Nora Petit']);
  assert.equal(thisYear.countLabel, '1 séjour');
});

test('the second list holds the stays of the same month a year earlier, and only them', () => {
  const { thisYear, lastYear } = build([stay(), stay({ clientName: 'Hugo Blin', startDate: '2026-05-08', endDate: '2026-05-11', totalSejour: 690, bookedOn: '2026-04-20' })], { coverageMonth: '2025-05' }); // date-literal-ok: pure inputs
  assert.deepEqual([names(thisYear), names(lastYear)], [['Nora Petit'], ['Hugo Blin']]);
  assert.deepEqual([lastYear.countLabel, lastYear.total, lastYear.rows[0].datesLabel], ['1 séjour', 690, '8 mai → 11 mai']);
});

test('cancelled stays and stays of the cancellation ledger are never listed', () => {
  const stays = [stay({ cancelledOn: '2026-12-20' }), stay({ id: undefined })]; // date-literal-ok: pure inputs
  assert.deepEqual(build(stays).thisYear.rows, []);
  assert.equal(build(stays).thisYear.emptyText, 'Aucun séjour.');
});

test('labels: list titles, exercise of the month, elision, missing client and platform', () => {
  const data = build([stay({ clientName: '', platform: '' })]);
  assert.equal(data.title, 'Séjours de mai');
  assert.equal(data.thisYear.label, 'Exercice 2026-2027 · mai 2027');
  assert.equal(data.lastYear.label, "L'an dernier · mai 2026");
  assert.deepEqual([data.thisYear.rows[0].clientName, data.thisYear.rows[0].platform], ['Client inconnu', null]);
  assert.equal(build([], { month: '2027-11' }).thisYear.label, 'Exercice 2027-2028 · novembre 2027');
  assert.deepEqual(['2027-04', '2027-08', '2026-10', '2027-01'].map((month) => build([], { month }).title),
    ["Séjours d'avril", "Séjours d'août", "Séjours d'octobre", 'Séjours de janvier']);
});

test('booking date: shown when trusted and up to the arrival, with its year when it is not the arrival\'s', () => {
  const booked = (o, extra) => build([stay(o)], extra).thisYear.rows[0].bookedLabel;
  assert.equal(booked({ bookedOn: '2027-01-02' }), 'réservé le 2 janv.'); // date-literal-ok: pure inputs
  assert.equal(booked({ bookedOn: '2026-12-02' }), 'réservé le 2 déc. 2026'); // date-literal-ok: pure inputs
  assert.equal(booked({ bookedOn: '2026-04-09' }), null, 'the import day'); // date-literal-ok: pure inputs
  assert.equal(booked({ bookedOn: '2026-12-02' }, { bookingTrustedFrom: null }), null);
  assert.equal(booked({ startDate: '2026-12-10', endDate: '2026-12-12', bookedOn: '2026-12-20' }, { month: '2026-12' }), null, 'entered after the arrival'); // date-literal-ok: pure inputs
});

test('a last-year month before the coverage start says so; a covered empty one says there is no stay', () => {
  assert.equal(build([], { month: '2026-05' }).lastYear.emptyText, 'Aucune donnée avant juin 2025.');
  assert.equal(build([], { month: '2026-06' }).lastYear.emptyText, 'Aucun séjour.');
});

test('model: client name, platform, missing amount and the logement filter come from the database; the date survives the filter', () => {
  const { db } = freshDb({ closingMonth: 9 });
  insert(db, { propertyId: 3, startDate: '2024-03-01', endDate: '2024-03-02', createdAt: '2024-01-01 10:00:00' }); // date-literal-ok: pure inputs
  const id = insert(db, { propertyId: 2, platform: 'airbnb', startDate: '2027-05-10', endDate: '2027-05-12', createdAt: '2026-12-01 10:00:00' }); // date-literal-ok: pure inputs
  insert(db, { startDate: '2027-05-20', endDate: '2027-05-22', createdAt: '2026-12-01 10:00:00', balanceAmount: 200 }); // date-literal-ok: pure inputs
  // Created after the listed stay, which stays the logement's earliest fiche: read per logement, its booking date would pass for an import day.
  insert(db, { kind: 'cancelled', propertyId: 2, startDate: '2027-05-14', endDate: '2027-05-16', createdAt: '2026-12-01 11:00:00', cancelledAt: '2026-12-01 10:00:00' }); // date-literal-ok: pure inputs
  const model = bookingPaceModel.buildModel(db);
  const { data } = model.getPaceMonth('2027-05', { today: TODAY, propertyId: '2' });
  assert.deepEqual(data.thisYear.rows.map((r) => [r.id, r.clientName, r.platform, r.amount, r.amountMissing, r.bookedLabel]),
    [[id, 'Jean Dupont', 'airbnb', 0, true, 'réservé le 1 déc. 2026']]);
  assert.equal(model.getPaceMonth('2027-05', { today: TODAY }).data.thisYear.total, 200);
  insert(db, { propertyId: 1, platform: 'direct', startDate: '2027-05-25', endDate: '2027-05-26', createdAt: '2026-12-01 10:00:00' }); // date-literal-ok: pure inputs
  assert.equal(model.getPaceMonth('2027-05', { today: TODAY }).data.thisYear.rows.at(-1).amountMissing, false, 'a free direct stay is priced');
});
