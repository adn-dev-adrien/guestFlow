// Shared fixture of the RevPAR / year-over-year suites (specs/accounting/finance-revpar-year-over-year.md). Not a
// test file. Two exercises long over (2023, 2024), so the figures never move with the calendar: a past
// day stays past. 2024 is a leap year; January and February 2024 are closed for every logement, and the
// Tente is closed in December 2024.
// « date-literal-ok »: rows of a closed exercise written straight to the table (no write path, no date
// window), and every suite reading them pins its clock (mock.timers) so that « today » never moves either.

const { freshDb, insert } = require('./financeDashboardFixture');

const LONG_AGO = '2023-01-02 10:00:00'; // date-literal-ok

function pinnedDashboard() {
  const ctx = freshDb({ properties: ['Gite', 'Tente'] });
  const { db } = ctx;
  db.prepare("INSERT INTO establishment_closures (propertyId, label, startDate, endDate) VALUES (NULL, 'Hiver', '2024-01-01', '2024-03-01')").run(); // date-literal-ok
  db.prepare("INSERT INTO establishment_closures (propertyId, label, startDate, endDate) VALUES (2, 'Tente pliée', '2024-12-01', '2025-01-01')").run(); // date-literal-ok
  // Fixed ids: the shared fixture's counter runs across every suite of a process.
  let id = 0;
  const paid = (r) => insert(db, { id: (id += 1), createdAt: LONG_AGO, balancePaid: 1, ...r });
  // 2023 — last year of the pinned exercise.
  paid({ propertyId: 1, startDate: '2023-05-01', endDate: '2023-05-03', balanceAmount: 200, balancePaidDate: '2023-05-03' }); // date-literal-ok
  paid({ propertyId: 1, startDate: '2023-07-10', endDate: '2023-07-15', balanceAmount: 500, balancePaidDate: '2023-07-15' }); // date-literal-ok
  paid({ propertyId: 2, startDate: '2023-08-01', endDate: '2023-08-04', balanceAmount: 300, balancePaidDate: '2023-08-04' }); // date-literal-ok
  // 2024 — the pinned exercise.
  paid({ propertyId: 1, startDate: '2024-07-08', endDate: '2024-07-14', depositAmount: 200, depositPaid: 1, depositPaidDate: '2024-05-01', balanceAmount: 500, balancePaidDate: '2024-07-14' }); // date-literal-ok
  paid({ propertyId: 2, startDate: '2024-08-02', endDate: '2024-08-06', balanceAmount: 400, balancePaidDate: '2024-08-06' }); // date-literal-ok
  paid({ propertyId: 2, startDate: '2024-09-10', endDate: '2024-09-13', platform: 'Booking', balanceAmount: 330, platformCommissionAmount: 30, balancePaidDate: '2024-09-20' }); // date-literal-ok
  paid({ propertyId: 1, startDate: '2024-10-01', endDate: '2024-10-03', balanceAmount: 0, balancePaidDate: '2024-10-03' }); // date-literal-ok
  // Attributed to 2025 (solde paid then), two of its nights in December 2024.
  paid({ propertyId: 1, startDate: '2024-12-30', endDate: '2025-01-02', balanceAmount: 300, balancePaidDate: '2025-01-02' }); // date-literal-ok
  return ctx;
}

// The fields this spec adds to GET /api/finance/dashboard (rules 1-3, 8, 12).
// specs/accounting/finance-revenue-by-stay-night.md §4.3 — `revenueMonthsByNight`, the second month list next to `revenueMonths`.
const ADDED = { hero: ['revPar', 'openNights', 'occupiedNights'], data: ['occupancyAll', 'comparison', 'cashProjection', 'revenueMonthsByNight'] };
// specs/accounting/finance-internal-cash-and-plugin-activity.md §4.3 — what that spec adds to the payload after the pin was taken: the scope kind and the activity cards, the
// caisse interne (hero, tile, months, comparison). The pin stays the stays' own figures.
// specs/accounting/finance-ht-collection-and-last-year-line.md rule 8 — `hero.htCollection`, a new field next to `revenueHt`.
const ADDED_BY_CASH = { hero: ['internalCash', 'htCollection'], data: ['scopeKind', 'activityId', 'allLabel', 'activities'] };

// specs/accounting/finance-dashboard-redesign.md rule 53 (D-HC9, 2026-11-06) — revenue per night and RevPAR moved to the
// revenue of the nights: those fields left the pin on purpose; finance-nights-revenue.unit.test.js pins them.
function withoutSuperseded(data) {
  const copy = JSON.parse(JSON.stringify(data));
  if (copy.hero) delete copy.hero.revenuePerNight;
  for (const p of copy.properties || []) delete p.revenuePerNight;
  if (copy.tiles && copy.tiles.properties) delete copy.tiles.properties.revPar;
  for (const r of copy.rows || []) { delete r.revenuePerNight; delete r.revPar; }
  if (copy.totals) { delete copy.totals.revenuePerNight; delete copy.totals.revPar; }
  return copy;
}

function withoutCash(copy) {
  for (const k of ADDED_BY_CASH.hero) delete copy.hero[k];
  for (const k of ADDED_BY_CASH.data) delete copy[k];
  if (copy.tiles) delete copy.tiles.internalCash;
  for (const m of copy.revenueMonths || []) delete m.internalCash;
  if (copy.comparison && copy.comparison.metrics) delete copy.comparison.metrics.internalCash;
}

// The dashboard payload as it was before this spec: the added fields removed. `fiscalYears` (the
// selector's options) grows with the calendar and is left out of the pin.
function withoutAdded(data) {
  const copy = withoutSuperseded(data);
  for (const k of ADDED.hero) delete copy.hero[k];
  for (const k of ADDED.data) delete copy[k];
  delete copy.fiscalYears;
  // specs/accounting/finance-last-year-whole-exercise.md rules 4-5 — `hero.cumulative[].upcoming` and `.toCome` are new, a point sits on today, and `previous` is drawn from
  // the first comparable day instead of only on a fully comparable window (pinned by finance-last-year-whole-exercise.unit.test.js).
  if (copy.hero && copy.hero.cumulative) copy.hero.cumulative.forEach((p) => { delete p.upcoming; delete p.toCome; delete p.previous; });
  withoutCash(copy);
  // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 21 — the « Versements à venir » tile.
  if (copy.tiles) delete copy.tiles.incoming;
  // specs/planning/mobile-dashboard-exercise-cash.md rule 11 — « Reste à encaisser » moved from the finished stays of every
  // exercise to the window's stays: its figures are pinned by finance-dashboard-exercise-cash.unit.test.js.
  if (copy.tiles) delete copy.tiles.toCollect;
  return copy;
}

// specs/planning/mobile-dashboard-exercise-cash.md rule 17 — the « Encaissé » detail gains its month groups and a date label per row.
function withoutAddedDetail(data) {
  const copy = JSON.parse(JSON.stringify(data));
  delete copy.groups;
  for (const r of copy.rows || []) delete r.dateLabel;
  return copy;
}

module.exports = { pinnedDashboard, withoutAdded, withoutAddedDetail, withoutSuperseded, withoutCash, ADDED, ADDED_BY_CASH, LONG_AGO };
