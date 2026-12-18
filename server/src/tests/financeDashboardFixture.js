// Shared fixture of the finance dashboard suites (specs/accounting/finance-dashboard-redesign.md): a test database on
// the real schema with the settings row, three properties and one client. Not a test file.

const { todayIso: localTodayIso } = require('../shared/localDate');
const { testDb, settings, property, client } = require('./testDb');
const financeModel = require('../domains/finance/models/financeModel');
const dashboardModel = require('../domains/finance/models/financeDashboardModel');

const THIS_YEAR = new Date().getFullYear();
const TODAY = localTodayIso();

function freshDb({ closingMonth = 12, properties = ['Gite', 'Tente', 'Yourte'] } = {}) {
  const db = testDb();
  settings(db, { vatRate: 10, fiscalYearEndMonth: closingMonth });
  properties.forEach((name, i) => property(db, { id: i + 1, name }));
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  return {
    db,
    finance: financeModel.buildModel(db),
    dashboard: dashboardModel.buildModel(db),
  };
}

let nextId = 1;
function insert(db, r) {
  const row = {
    id: nextId++, kind: 'reservation', clientId: 1, propertyId: 1, platform: 'direct',
    requestOrigin: null, attributionChannel: null, balanceAmount: 0, ...r,
  };
  const cols = Object.keys(row);
  db.prepare(`INSERT INTO reservations (${cols.join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`).run(row);
  return row.id;
}

const sum = (list, key) => Math.round(list.reduce((n, x) => n + (typeof key === 'function' ? key(x) : x[key]), 0) * 100) / 100;

module.exports = { freshDb, insert, sum, THIS_YEAR, TODAY };
