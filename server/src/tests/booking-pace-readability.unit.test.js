const test = require('node:test');
const assert = require('node:assert/strict');

// specs/pricing/booking-pace-readability.md — one answer, one curve, one row per month: the stay-year horizon,
// the answer sentences, the cumulative curve and its comparable cut, the bullet rows, the month scope, the pickup
// scoped to the horizon, and the `horizon` / default-measure contract. Pure inputs: the clock is a parameter.
const { freshDb, insert } = require('./financeDashboardFixture');
const bookingPaceModel = require('../domains/reservations/models/bookingPaceModel');
const pace = require('../domains/finance/utils/bookingPace');

const TODAY = '2026-12-07'; // date-literal-ok: pure inputs
const stay = (o) => ({ propertyId: 1, totalSejour: 0, cancelledOn: null, ...o });
const build = (stays, extra = {}) => pace.buildPace({ stays, today: TODAY, metric: 'nights', coverageMonth: '2024-03', ...extra }); // date-literal-ok: pure inputs
const row = (data, ym) => data.months.find((m) => m.month === ym);
const dayDiff = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;

// An initial import (booking dates trusted from the day after), two stays of last year, two of the stay year.
const comparableStays = () => [
  stay({ startDate: '2024-03-01', endDate: '2024-03-02', bookedOn: '2024-01-01' }), // date-literal-ok: pure inputs
  stay({ startDate: '2026-06-10', endDate: '2026-06-14', bookedOn: '2025-11-01' }), // date-literal-ok: pure inputs
  stay({ startDate: '2026-06-20', endDate: '2026-06-22', bookedOn: '2026-02-01' }), // date-literal-ok: pure inputs
  stay({ startDate: '2026-07-01', endDate: '2026-07-03', bookedOn: '2025-12-01' }), // date-literal-ok: pure inputs
  stay({ startDate: '2027-06-10', endDate: '2027-06-16', bookedOn: '2026-11-01' }), // date-literal-ok: pure inputs
  stay({ startDate: '2027-07-01', endDate: '2027-07-02', bookedOn: '2026-11-20' }), // date-literal-ok: pure inputs
];

// Booking dates only from 12 April 2026: nothing is comparable before 13 April 2027.
const importedStays = () => [
  stay({ startDate: '2026-06-10', endDate: '2026-06-12', bookedOn: '2026-04-12' }), // date-literal-ok: pure inputs
  stay({ startDate: '2027-06-10', endDate: '2027-06-16', bookedOn: '2026-11-01' }), // date-literal-ok: pure inputs
];

test('rule 1 — the stay year is the current year until 30 September, the next one from 1 October', () => {
  assert.equal(pace.stayYearOf('2026-09-30'), 2026); // date-literal-ok: pure inputs
  assert.equal(pace.stayYearOf('2026-10-01'), 2027); // date-literal-ok: pure inputs
  assert.equal(pace.stayYearOf('2026-12-31'), 2027); // date-literal-ok: pure inputs
  assert.equal(pace.stayYearOf('2027-01-01'), 2027); // date-literal-ok: pure inputs
});

test('rule 1 — « year » lists January to December of the stay year, « rolling » the twelve months from today\'s', () => {
  const year = build(comparableStays());
  assert.deepEqual(year.horizon, { kind: 'year', label: 'Année 2027', from: '2027-01-01', to: '2027-12-31' }); // date-literal-ok: pure inputs
  assert.deepEqual([year.months[0].month, year.months[11].month], ['2027-01', '2027-12']);
  assert.deepEqual(year.horizons, [{ kind: 'year', label: 'Année 2027' }, { kind: 'rolling', label: '12 prochains mois' }]);
  const rolling = build(comparableStays(), { horizon: 'rolling' });
  assert.deepEqual(rolling.horizon, { kind: 'rolling', label: '12 prochains mois', from: '2026-12-01', to: '2027-11-30' }); // date-literal-ok: pure inputs
  assert.deepEqual([rolling.months[0].month, rolling.months[11].month], ['2026-12', '2027-11']);
});

test('rules 1-2 — default horizon is the stay year and the default measure is nights; an unknown horizon is refused', () => {
  const { db } = freshDb();
  db.exec(`ALTER TABLE reservations ADD COLUMN cancelledAt TEXT;
    CREATE TABLE booking_pace_cancellations (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER NOT NULL, propertyId INTEGER,
      startDate TEXT NOT NULL, endDate TEXT NOT NULL, totalSejour REAL NOT NULL DEFAULT 0, reservationCreatedAt TEXT,
      cancelledAt TEXT NOT NULL DEFAULT (datetime('now')), createdAt TEXT NOT NULL DEFAULT (datetime('now')));`);
  insert(db, { startDate: '2027-06-10', endDate: '2027-06-13', createdAt: '2026-11-01 10:00:00' }); // date-literal-ok: pure inputs
  const model = bookingPaceModel.buildModel(db);
  const { data } = model.getPace({ today: TODAY });
  assert.equal(data.metric, 'nights');
  assert.equal(data.horizon.kind, 'year');
  assert.equal(row(data, '2027-06').current, 3);
  assert.deepEqual(model.getPace({ today: TODAY, horizon: 'weekly' }), { ok: false, status: 400, error: 'Horizon inconnu.' });
  assert.equal(model.getPace({ today: TODAY, horizon: 'rolling' }).data.horizon.kind, 'rolling');
});

test('rule 3 — comparable answer: ahead, with its sentence, its % and the share of last year\'s final', () => {
  const { answer } = build(comparableStays());
  assert.equal(answer.tone, 'success');
  assert.equal(answer.title, "En avance sur l'an dernier à la même date");
  assert.equal(answer.change, 16.7);
  assert.equal(answer.text, "Au 7 déc. : 7 nuits réservées, contre 6 l'an dernier à la même date. L'an dernier a fini à 8 : déjà 88 % atteints.");
  assert.equal(answer.notice, null);
});

test('rule 3 — behind beyond 5 %, level within it', () => {
  const behind = build(comparableStays().filter((s) => s.startDate !== '2027-06-10')).answer; // date-literal-ok: pure inputs
  assert.equal(behind.tone, 'error');
  assert.equal(behind.title, "En retard sur l'an dernier à la même date");
  const level = build([
    stay({ startDate: '2024-03-01', endDate: '2024-03-02', bookedOn: '2024-01-01' }), // date-literal-ok: pure inputs
    stay({ startDate: '2026-06-10', endDate: '2026-06-14', bookedOn: '2025-11-01' }), // date-literal-ok: pure inputs
    stay({ startDate: '2027-06-10', endDate: '2027-06-14', bookedOn: '2026-11-01' }), // date-literal-ok: pure inputs
  ]).answer;
  assert.equal(level.tone, 'neutral');
  assert.equal(level.title, "Au même niveau que l'an dernier à la même date");
});

test('rule 3 — the sentence follows the measure', () => {
  const stays = comparableStays().map((s) => ({ ...s, totalSejour: 100 }));
  assert.match(build(stays, { metric: 'reservations' }).answer.text, /^Au 7 déc\. : 2 réservations, contre 2 l'an dernier à la même date\./);
  assert.match(build(stays, { metric: 'revenue' }).answer.text, /^Au 7 déc\. : \d+ €, contre \d+ € l'an dernier à la même date\./);
});

test('rule 3 — not comparable: the count, last year\'s final and the dated notice', () => {
  const data = build(importedStays(), { coverageMonth: '2026-06' });
  assert.equal(data.comparable, false);
  assert.equal(data.comparableFrom, '2027-04-13'); // date-literal-ok: pure inputs
  assert.equal(data.answer.title, '6 nuits réservées au 7 déc.');
  assert.equal(data.answer.text, "L'an dernier a fini à 2 nuits sur 7 mois connus.", 'the final covers the months last year exists for, and says so');
  assert.equal(data.answer.change, null);
  assert.match(data.answer.notice, /à partir du 13 avril 2027/);
});

test('rule 4 — the curve: a point every 3 days from 270 days before the scope, to its last day, today included', () => {
  const { curve } = build(comparableStays());
  assert.equal(curve.from, '2026-04-06'); // date-literal-ok: pure inputs
  assert.equal(curve.to, '2027-12-31'); // date-literal-ok: pure inputs
  assert.equal(curve.stayFrom, '2027-01-01'); // date-literal-ok: pure inputs
  assert.equal(curve.today, TODAY);
  assert.equal(dayDiff(curve.points[0].date, curve.points[1].date), 3);
  assert.equal(curve.points.at(-1).date, curve.to);
  assert.ok(curve.points.some((p) => p.date === TODAY));
  const dates = curve.points.map((p) => p.date);
  assert.deepEqual(dates, [...dates].sort());
});

test('rule 4 — this year is drawn up to today, last year over the whole span shifted by a year; gap and final labelled', () => {
  const { curve } = build(comparableStays());
  const at = (d) => curve.points.find((p) => p.date === d);
  assert.equal(at(TODAY).current, 7);
  assert.equal(at(TODAY).lastYear, 6);
  const after = curve.points.filter((p) => p.date > TODAY);
  assert.ok(after.length > 0 && after.every((p) => p.current == null && p.lastYear != null));
  assert.deepEqual(curve.gap, { current: 7, lastYear: 6, label: '+1', tone: 'success' });
  assert.equal(curve.finalLastYear, 8);
  assert.equal(curve.finalLabel, '8');
  assert.equal(curve.points.at(-1).lastYear, 8);
});

test('rule 5 — not comparable: the line of last year only from the day it becomes comparable, this year starts the day booking dates are trusted, the final stays', () => {
  const { curve } = build(importedStays(), { coverageMonth: '2026-06' });
  assert.ok(curve.points.filter((p) => p.date < '2027-04-13').every((p) => p.lastYear == null), 'nothing before comparableFrom'); // date-literal-ok: pure inputs
  assert.ok(curve.points.some((p) => p.date >= '2027-04-13' && p.lastYear != null)); // date-literal-ok: pure inputs
  const drawn = curve.points.filter((p) => p.current != null);
  assert.ok(drawn.length > 0);
  assert.ok(drawn.every((p) => p.date >= '2026-04-13'), 'never the import day\'s vertical step'); // date-literal-ok: pure inputs
  assert.equal(curve.gap, null);
  assert.equal(curve.finalLastYear, 2);
  assert.equal(curve.finalLabel, '2');
});

test('rule 6 — one row per month: figures, shared bullet scale, tick only when comparable, écart', () => {
  const data = build(comparableStays());
  const june = row(data, '2027-06');
  assert.deepEqual([june.current, june.sameTimeLastYear, june.lastYearFinal, june.delta], [6, 4, 6, 2]);
  assert.deepEqual([june.deltaLabel, june.tone, june.figures], ['▲ +2', 'success', '6 / 6']);
  assert.deepEqual(june.bar, { final: 100, current: 100, tick: 67 });
  const july = row(data, '2027-07');
  assert.deepEqual([july.deltaLabel, july.tone, july.figures], ['▼ −1', 'error', '1 / 2']);
  assert.deepEqual(july.bar, { final: 33, current: 17, tick: 33 });
  assert.equal(row(data, '2027-01').deltaLabel, '=');
  assert.equal(row(data, '2027-01').tone, 'neutral');
  assert.equal(june.ariaLabel, "Juin 2027 : 6 nuits réservées, l'an dernier à la même date 4, l'an dernier au final 6");
  const notYet = row(build(importedStays(), { coverageMonth: '2026-06' }), '2027-06');
  assert.deepEqual([notYet.deltaLabel, notYet.sameTimeLastYear, notYet.bar.tick], ['—', null, null]);
  assert.equal(notYet.ariaLabel, "Juin 2027 : 6 nuits réservées, l'an dernier au final 2");
});

test('rule 6 — « = » when the rounded values are equal, revenue included', () => {
  const stays = [
    stay({ startDate: '2024-03-01', endDate: '2024-03-02', bookedOn: '2024-01-01' }), // date-literal-ok: pure inputs
    stay({ startDate: '2026-06-10', endDate: '2026-06-12', bookedOn: '2025-11-01', totalSejour: 200.2 }), // date-literal-ok: pure inputs
    stay({ startDate: '2027-06-10', endDate: '2027-06-12', bookedOn: '2026-11-01', totalSejour: 199.8 }), // date-literal-ok: pure inputs
  ];
  const june = row(build(stays, { metric: 'revenue' }), '2027-06');
  assert.equal(june.deltaLabel, '=');
});

test('rule 7 — a month scope: its own answer and curve, from 270 days before its first day to its last', () => {
  const data = pace.buildMonthPace({ stays: comparableStays(), month: '2027-06', today: TODAY, metric: 'nights', coverageMonth: '2024-03' }); // date-literal-ok: pure inputs
  assert.equal(data.label, 'juin 2027');
  assert.equal(data.answer.change, 50);
  assert.equal(data.answer.tone, 'success');
  assert.equal(data.curve.from, '2026-09-04'); // date-literal-ok: pure inputs
  assert.equal(data.curve.to, '2027-06-30'); // date-literal-ok: pure inputs
  assert.equal(data.curve.stayFrom, '2027-06-01'); // date-literal-ok: pure inputs
  assert.equal(data.curve.gap.label, '+2');
  assert.equal(data.curve.finalLabel, '6');
});

test('rule 8 — the pickup is scoped to the horizon', () => {
  const stays = [...comparableStays(), stay({ startDate: '2026-12-20', endDate: '2026-12-22', bookedOn: '2026-12-05' })]; // date-literal-ok: pure inputs
  assert.equal(build(stays).pickup.last7.current, 0);
  assert.equal(build(stays).pickup.last30.current, 1);
  assert.equal(build(stays, { horizon: 'rolling' }).pickup.last7.current, 2);
  assert.equal(build(stays, { horizon: 'rolling' }).pickup.last30.current, 3);
});

// Review of 2026-12-07 — a horizon only partly comparable: the sentence, the gap and this year's line speak of the same months.
test('rules 3-4 — partly comparable horizon: the answer names its months, the curve at today equals the answer on both lines', () => {
  const data = build(comparableStays(), { coverageMonth: '2026-04' }); // date-literal-ok: pure inputs
  const comparableRows = data.months.filter((m) => m.sameTimeLastYear != null);
  assert.ok(comparableRows.length > 0 && comparableRows.length < data.months.length);
  assert.match(data.answer.text, new RegExp(`^Sur ${comparableRows.length} mois comparables?, au`));
  const atToday = data.curve.points.find((p) => p.date === TODAY);
  const own = comparableRows.reduce((n, m) => n + m.current, 0);
  const lastYear = comparableRows.reduce((n, m) => n + m.sameTimeLastYear, 0);
  assert.equal(atToday.current, own);
  assert.equal(atToday.lastYear, lastYear);
  if (data.curve.gap) assert.deepEqual([data.curve.gap.current, data.curve.gap.lastYear], [own, lastYear]);
});

test('rule 4 (review of 2026-12-07) — a month more than 270 days away still has today in its window', () => {
  const data = pace.buildMonthPace({ stays: comparableStays(), month: '2027-11', today: TODAY, metric: 'nights', coverageMonth: '2024-03' }); // date-literal-ok: pure inputs
  assert.ok(data.curve.from <= TODAY);
  assert.ok(data.curve.points.some((p) => p.date === TODAY && p.current != null));
});

