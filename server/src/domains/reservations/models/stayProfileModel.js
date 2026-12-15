// « Répartition des séjours » of « Canaux et séjours » (specs/accounting/finance-channels-and-stays.md rule 15, the
// breakdowns of specs/accounting/stay-profile.md). It COMPOSES the Suivi financier: the exercise, the logement filter and
// their refusals are the dashboard's (`context`), the stays and their « total de séjour » are financeModel.getSummary's.
// The stays are those ARRIVING in the exercise; what it adds is the bucketing (utils/stayProfile.js). `channelOf` stays
// here for « Canaux et séjours » (finance/models/platformMonthlyModel.js).

const financeModel = require('../../finance/models/financeModel');
const dashboardModel = require('../../finance/models/financeDashboardModel');
const { exerciseMonths } = require('../../finance/utils/exerciseOverview');
const { bookingChannelOf } = require('../../../shared/attributionChannel');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { bookingDayOf } = require('../../settings/utils/vatRegime');
const { profileOf } = require('../utils/stayProfile');
const { DIRECT_CHANNEL } = require('../../pricing/constants/stayProfileBuckets');

// Rule 15 (D-HC8) — every panel names the money it reads; this page reads stay totals only.
const SOURCE = 'stays';
const SOURCE_LABEL = 'Sur les montants des séjours';

const DIMENSIONS = [
  { key: 'length', label: 'Durée' },
  { key: 'lead', label: 'Délai' },
  { key: 'price', label: 'Tranche de prix' },
];

// Rule 5 — a platform keeps the « Canaux » tile's row (key and label); every own channel is « Direct ».
function channelOf(r) {
  const ch = bookingChannelOf(r, isDirectChannel);
  return ch.group === 'platform' ? { key: ch.key, label: ch.label } : DIRECT_CHANNEL;
}

const toStay = (paceStartOf) => (r) => ({
  totalSejour: r.totalSejour,
  nights: r.nights,
  startDate: r.startDate,
  bookedOn: bookingDayOf(r.createdAt),
  paceStart: paceStartOf(r.propertyId),
});

function createStayProfileModel(finance, dashboard) {
  function getStayProfile(params = {}) {
    // The exercise only: no month or custom window on the merged page (rule 12).
    const ctx = dashboard.context({ fiscalYear: params.fiscalYear, propertyId: params.propertyId });
    if (!ctx.ok) return ctx;
    const { exercise, propertyId, allProperties } = ctx;
    const summary = finance.getSummary({ from: '1900-01-01', to: '2999-12-31', fiscalYear: exercise.key, propertyId });
    // Rule 15 — counted at arrival: a stay belongs to the exercise of its arrival, whatever its attribution date.
    const arriving = summary.reservations.filter((r) => String(r.startDate).slice(0, 10) >= exercise.from && String(r.startDate).slice(0, 10) <= exercise.to);
    // Rule 23 — one tracking start per logement, so the logements' breakdowns add up to « Tous ».
    const starts = new Map();
    const paceStartOf = (id) => {
      if (!starts.has(id)) starts.set(id, dashboard.trackingStart(id));
      return starts.get(id);
    };
    const profile = profileOf(arriving.map(toStay(paceStartOf)));
    return {
      ok: true,
      data: {
        fiscalYear: ctx.exercise,
        // specs/accounting/finance-dashboard-redesign.md rule 57 — the served exercise is always among the options.
        fiscalYears: dashboardModel.withServedExercise(summary.fiscalYears, ctx.exercise),
        months: exerciseMonths(exercise.from, exercise.to).map((m) => ({ month: m.month, label: m.label })),
        propertyId,
        properties: allProperties.map((p) => ({ id: p.id, name: p.name })),
        empty: profile.totals.count === 0,
        totals: profile.totals,
        dimensions: DIMENSIONS.map((d) => ({ ...d, source: SOURCE, sourceLabel: SOURCE_LABEL, rows: profile[d.key] })),
      },
    };
  }

  return { getStayProfile };
}

let defaultModel = null;
// The production model, built on first use so that requiring this file opens no database.
function getStayProfile(params) {
  defaultModel = defaultModel || createStayProfileModel(financeModel, dashboardModel);
  return defaultModel.getStayProfile(params);
}

function buildModel(database) {
  return createStayProfileModel(financeModel.buildModel(database), dashboardModel.buildModel(database));
}

module.exports = { getStayProfile, buildModel, channelOf, DIMENSIONS };
