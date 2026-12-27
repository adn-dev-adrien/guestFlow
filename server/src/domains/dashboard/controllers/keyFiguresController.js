/**
 * GET /api/dashboard/key-figures (specs/planning/dashboard-day-strip-and-key-figures.md rules 10-11): the two figures of the current
 * month the home shows at the top. Nothing is computed here: the finance dashboard model answers for the month window and this
 * only picks « Encaissé » and the occupancy, with their year-over-year, and writes the captions.
 */

const financeDashboard = require('../../finance/models/financeDashboardModel');
const { getTodayIsoDate } = require('../../pricing/utils/reservationHelpers');

const percentOf = (rate) => (rate == null ? null : Math.round(rate * 1000) / 10);

// The Suivi financier's comparison of a figure, or null when it does not compare (no year-earlier data).
const comparisonOf = (metric, shape = (n) => n) => (metric && metric.comparable
  ? { change: metric.change, previous: metric.previous == null ? null : shape(metric.previous), unit: metric.unit }
  : null);

const nightsCaption = (occupied, open) => `${occupied} nuit${occupied > 1 ? 's' : ''} sur ${open}`;

function buildController({ dashboard = financeDashboard, today = getTodayIsoDate } = {}) {
  return {
    get(req, res) {
      const month = today().slice(0, 7);
      const result = dashboard.getDashboard({ period: 'month', month });
      if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
      const { tiles, hero, comparison } = result.data;
      const metrics = (comparison && comparison.metrics) || {};
      const href = `/finance?periode=month&mois=${month}`;
      return res.json({
        month,
        figures: [
          {
            key: 'collectedMonth', label: 'Encaissé ce mois', value: tiles.collected.amount, format: 'amount', caption: '',
            comparison: comparisonOf(metrics.collected), href,
          },
          {
            key: 'occupancyMonth', label: 'Occupation du mois', value: percentOf(hero.occupancy), format: 'percent',
            caption: nightsCaption(hero.occupiedNights, hero.openNights), comparison: comparisonOf(metrics.occupancy, percentOf), href,
          },
        ],
      });
    },
  };
}

const defaultController = buildController();
defaultController.buildController = buildController;

module.exports = defaultController;
