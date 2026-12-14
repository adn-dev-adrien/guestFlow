// Shared fixture of the « Plateformes par mois » suites (specs/accounting/platform-monthly-nights-and-revenue.md). Not a test file.
// `Y` is a whole exercise already over (last calendar year), `Y - 1` the one before it, `Y - 2` holds the import
// stay that opens the history: the earliest stay of the scope, so `Y - 1` and `Y` are comparable.

const { freshDb, insert, TODAY, THIS_YEAR } = require('./financeDashboardFixture');
const platformMonthlyModel = require('../domains/finance/models/platformMonthlyModel');

const Y = THIS_YEAR - 1;

function setup({ imported = true, closingMonth = 12 } = {}) {
  const env = freshDb({ closingMonth });
  env.model = platformMonthlyModel.buildModel(env.db);
  // The initial import, long before: its creation day is the tracking start's reference.
  if (imported) insert(env.db, { platform: 'Booking', startDate: `${Y - 2}-01-10`, endDate: `${Y - 2}-01-12`, createdAt: `${Y - 2}-01-02 10:00:00`, balanceAmount: 100 });
  env.read = (params = {}) => {
    const out = env.model.getPlatformsMonthly({ exercice: Y, ...params });
    if (!out.ok) throw new Error(`refused: ${out.error}`);
    return out.data;
  };
  return env;
}

const month = (data, ym) => data.months.find((m) => m.month === ym);
const cell = (data, ym, key) => month(data, ym).cells[key];

module.exports = { setup, insert, month, cell, Y, TODAY, THIS_YEAR };
