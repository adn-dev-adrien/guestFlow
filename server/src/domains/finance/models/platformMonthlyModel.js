// « Plateformes par mois » (specs/accounting/platform-monthly-nights-and-revenue.md). It COMPOSES the Suivi financier:
// exercise, logement and their refusals are the dashboard's (`context`), the stays and their « total de
// séjour » are financeModel.getSummary's, the channel is the « Profil des séjours »' (« Direct » for every
// own channel), the commission the dashboard's. What it adds is the reading by night (utils/platformMonthly.js).

const financeModel = require('./financeModel');
const dashboardModel = require('./financeDashboardModel');
const stayProfileModel = require('../../reservations/models/stayProfileModel');
const fiscalYearUtil = require('../utils/fiscalYear');
const yoy = require('../utils/yearOverYear');
const { monthLabel } = require('../utils/financeWindow');
const { withoutTouristTax } = require('../../reservations/utils/stayProfile');
const { buildPlatformMonthly } = require('../utils/platformMonthly');

const UNKNOWN_RANK = 'Classement inconnu.';
const SHOWN = { 1: 1, 2: 2, all: Infinity };

function createModel(finance, dashboard, database) {
  function getPlatformsMonthly({ exercice, logement, rang } = {}) {
    const shownKey = rang == null || rang === '' ? '2' : String(rang);
    if (!Object.prototype.hasOwnProperty.call(SHOWN, shownKey)) return { ok: false, status: 400, error: UNKNOWN_RANK };
    const ctx = dashboard.context({ fiscalYear: exercice, propertyId: logement });
    if (!ctx.ok) return ctx;
    // A plugin's activity card is not a logement: it holds no night.
    if (ctx.activityId) return { ok: false, status: 400, error: 'Logement inconnu.' };
    const { exercise, propertyId, today } = ctx;
    const endMonth = financeModel.helpers.getFiscalYearEndMonth(database);

    // Every stay of the scope, whatever its attribution date: a night belongs to the month it is slept.
    const all = finance.getSummary({ from: '1900-01-01', to: '2999-12-31', fiscalYear: exercise.key, propertyId }).reservations;
    const taxed = finance.withTouristTaxInTotal(all);
    const stays = taxed.map((r) => ({
      id: r.id,
      propertyId: r.propertyId,
      startDate: r.startDate,
      endDate: r.endDate,
      net: withoutTouristTax({ totalSejour: r.totalSejour, taxInTotal: r.taxInTotal }),
      commission: dashboardModel.commissionOf(r),
      channel: stayProfileModel.channelOf(r),
      createdDay: r.createdAt ? String(r.createdAt).slice(0, 10) : null,
    }));

    const earliest = stays.reduce((min, s) => (min == null || s.startDate < min ? s.startDate : min), null);
    const latest = stays.reduce((max, s) => (max == null || s.endDate > max ? s.endDate : max), null);
    const earliestExercise = earliest ? fiscalYearUtil.containing(endMonth, earliest) : null;
    const lowest = earliestExercise ? Math.min(earliestExercise.key, exercise.key) : exercise.key;
    const currentKey = fiscalYearUtil.containing(endMonth, today).key;
    const history = [];
    for (let key = exercise.key; key >= lowest; key -= 1) {
      const bounds = fiscalYearUtil.boundsForEndYear(endMonth, key);
      history.push({
        ...bounds,
        isCurrent: key === currentKey,
        previousLabel: fiscalYearUtil.boundsForEndYear(endMonth, key - 1).label,
      });
    }
    const options = fiscalYearUtil.list(endMonth, { minDate: earliest, maxDate: latest, today })
      .map((f) => ({ key: f.key, label: f.label, isCurrent: f.isCurrent }));
    if (!options.some((o) => o.key === exercise.key)) options.push({ key: exercise.key, label: exercise.label, isCurrent: Boolean(exercise.isCurrent) });

    const cover = dashboard.coverage(propertyId);
    // The tracking start from the creation days alone: no second pricing pass over every stay.
    const paceStart = finance.getPaceStart({ propertyId });
    const knownAt = yoy.lastYearSnapshotKnown(today, paceStart) ? yoy.shiftYear(today, -1) : null;
    const built = buildPlatformMonthly({
      exercise,
      previousExercise: { key: exercise.key - 1, label: exercise.previousLabel },
      history,
      options,
      stays,
      knownAt,
      coverage: cover,
      today,
      shown: SHOWN[shownKey],
      // The dashboard's notice (rule 24 of the stay profile): nothing to wait for before the history starts.
      notice: cover && exercise.to >= `${cover}-01`
        ? `Historique depuis ${monthLabel(cover)} : pas encore d'an dernier à comparer.`
        : null,
    });
    return {
      ok: true,
      data: { ...built, propertyId, properties: ctx.allProperties.map((p) => ({ id: p.id, name: p.name })) },
    };
  }
  return { getPlatformsMonthly };
}

let defaultModel = null;
// The production model, built on first use so that requiring this file opens no database.
function getPlatformsMonthly(params) {
  if (!defaultModel) defaultModel = createModel(financeModel, dashboardModel, require('../../../database'));
  return defaultModel.getPlatformsMonthly(params);
}

function buildModel(database) {
  return createModel(financeModel.buildModel(database), dashboardModel.buildModel(database), database);
}

module.exports = { getPlatformsMonthly, buildModel };
