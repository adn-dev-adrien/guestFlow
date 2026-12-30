/**
 * Planning controller — aggregate endpoints of the home and the Planning page: the day lists, the days
 * of a window, the breakfast list and the option-card ticks. The laundry endpoints belong to the
 * `linen` plugin (specs/plugins/plugins-phase-2-hosts.md rule 4), the resource cards to `hourly-resources`
 * (specs/plugins/plugins-phase-3c-hourly-resources.md rule 10).
 */

const breakfastModel = require('../../catalogue/models/breakfastModel');
const planningOptionCardsModel = require('../../reservations/models/planningOptionCardsModel');
const planningAlertsModel = require('../models/planningAlertsModel');
const planningDaysModel = require('../models/planningDaysModel');
const propertyLookupModel = require('../../catalogue/models/propertyLookupModel');
const reservationsModel = require('../../reservations/models/reservationsModel');
const { asText, isOptionalText, numeric, isFlag } = require('../../../shared/bodyText');
const { getTodayIsoDate } = require('../../pricing/utils/reservationHelpers');
const { isReceptionOnly } = require('../../settings/constants/roles');
const { toReceptionReservationView } = require('../../reservations/utils/receptionView');
const { frenchDayLabel, toArrivalCard, toDepartureRow } = require('../../reservations/utils/upcomingArrivals');
const { checkWindow, relativeLabel, windowDays, idsByDate } = require('../../reservations/utils/planningDays');
const { expandComposedStays } = require('../../reservations/utils/composedStayCards');
const stayComposers = require('../../catalogue/utils/stayComposers');
const { arrangeDayEvents, departureWaitsForArrival, staySasOf } = require('../../reservations/utils/dayEvents');
const { addDays } = require('../../../shared/dateDays');
const { daySummary } = require('../utils/daySummary');

// Rules 2-3 — a stay shows on its own day; the plugins' events cover today and the 6 days after.
const PLUGIN_EVENTS_HORIZON_DAYS = 6;
const DEFAULT_CHECK_OUT = '10:00';
const DEFAULT_CHECK_IN = '15:00';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isIsoDate(value) {
  return typeof value === 'string' && ISO_DATE_RE.test(value);
}

function buildController({
  breakfastModel: injectedBreakfastModel = breakfastModel,
  planningOptionCardsModel: injectedOptionCardsModel = planningOptionCardsModel,
  planningAlertsModel: injectedAlertsModel = planningAlertsModel,
  planningDaysModel: injectedDaysModel = planningDaysModel,
  detailOf = (id) => reservationsModel.getByIdWithDetails(id),
  today = getTodayIsoDate,
  dayEventsOfPlugins = (window) => require('../../settings/ports/pluginHost').dayEvents(window),
  isSasLive = () => { try { return require('../../settings/ports/pluginHost').registry.isLive('sas'); } catch { return false; } },
  labelStays = (rows) => stayComposers.withComposedPropertyLabel(require('../../../database'), rows, 'reservationId'),
  composed = {
    displayOf: (ids) => stayComposers.displayOf(require('../../../database'), ids),
    nameOf: (id) => (propertyLookupModel.nameRow(require('../../../database'), id) || { name: `#${id}` }).name,
  },
} = {}) {
  // The stay as the requester may read it: the detailed model shape, finance-free for reception.
  const stayReader = (req) => {
    const cache = new Map();
    return (id) => {
      if (!cache.has(id)) {
        const detail = detailOf(id);
        cache.set(id, detail && isReceptionOnly(req.user) ? toReceptionReservationView(detail) : detail);
      }
      return cache.get(id);
    };
  };
  const stays = (ids, read) => (ids || []).map(read).filter(Boolean);
  // Rule 22 — a composed stay is one card per occupied property; its closed-only properties are « Bloqué » rows.
  const cardsOf = (list) => expandComposedStays(list, composed);

  return {
    /**
     * GET /api/planning/today (specs/planning/dashboard-upcoming-events.md rules 1-5, dashboard-planning-scroll.md rules 1-3): the home in
     * one call — `events`, today's stay departures and arrivals and what the plugins bring over the next days (the bath), in
     * chronological order (a stay's departure only once its arrival is ticked, each tile carrying its `sas` button state:
     * specs/planning/dashboard-events-fiche-and-sas.md rules 1, 5) — and, when nobody arrives, the next arrival day.
     */
    today(req, res) {
      const current = today();
      const reception = isReceptionOnly(req.user);
      const read = stayReader(req);
      const arrivals = idsByDate(injectedDaysModel.arrivalsInRange(current, current))[current];
      const departures = idsByDate(injectedDaysModel.departuresInRange(current, current))[current];
      let nextArrival = null;
      if (!arrivals) {
        const date = injectedDaysModel.nextArrivalDayAfter(current);
        if (date) {
          nextArrival = {
            date,
            label: frenchDayLabel(date, current),
            relativeLabel: relativeLabel(current, date),
            reservations: cardsOf(stays(idsByDate(injectedDaysModel.arrivalsInRange(date, date))[date], read)).cards,
          };
        }
      }
      const sasLive = Boolean(isSasLive());
      const stayEvent = (kind, timeField, defaultTime, doneField) => (reservation) => {
        const sas = staySasOf(reservation, kind, { sasLive });
        return {
          key: `${kind}-${reservation.cardKey || reservation.id}`,
          kind,
          date: current,
          time: reservation[timeField] || defaultTime,
          done: Boolean(reservation[doneField]),
          place: reservation.propertyName,
          reservation,
          ...(sas && { sas }),
        };
      };
      const events = [
        ...cardsOf(stays(departures, read)).cards.filter((card) => !departureWaitsForArrival(card)).map(stayEvent('departure', 'checkOutTime', DEFAULT_CHECK_OUT, 'checkOutDone')),
        ...cardsOf(stays(arrivals, read)).cards.map(stayEvent('arrival', 'checkInTime', DEFAULT_CHECK_IN, 'checkInDone')),
        ...dayEventsOfPlugins({ from: current, to: addDays(current, PLUGIN_EVENTS_HORIZON_DAYS), reception }),
      ];
      const arranged = arrangeDayEvents(events, current);
      // Rule 6-7 of dashboard-day-strip-and-key-figures — the strip counts the stays drawn in `events`, plus who sleeps here tonight.
      // Reception has no fiche to open, so it is not told who (specs/planning/dashboard-on-site-list-and-phone-scroll.md rule 8).
      const summary = daySummary({
        events: arranged,
        inHouse: injectedDaysModel.inHouseOn(current),
        properties: injectedDaysModel.propertyCount(),
        stays: reception ? undefined : labelStays(injectedDaysModel.inHouseStaysOn(current)),
      });
      // Rule 14 — the stays begun before today and leaving after it, the soonest departure first; today's arrivals are in `events`.
      const inProgress = cardsOf(stays(injectedDaysModel.inProgressOn(current).map((row) => row.id), read)).cards.map((reservation) => ({
        key: `stay-${reservation.cardKey || reservation.id}`,
        untilLabel: `jusqu'au ${frenchDayLabel(reservation.endDate, current)}`,
        reservation,
      }));
      return res.json({ today: current, events: arranged, daySummary: summary, inProgress, nextArrival });
    },

    /**
     * GET /api/planning/days?from&to (rules 8–9): every calendar day of a window, at most 31 days,
     * with its arrivals, departures, breakfast and option cards, plus the window's cleaning alerts.
     * `propertyId` (specs/planning/planning-two-views.md rule 12) keeps one property's lines; an unknown id is ignored.
     */
    days(req, res) {
      const from = (req.query && req.query.from) || '';
      const to = (req.query && req.query.to) || '';
      const invalid = checkWindow(from, to);
      if (invalid) return res.status(400).json({ error: invalid, message: 'Période invalide.' });
      const current = today();
      const read = stayReader(req);
      const propertyId = Number(req.query && req.query.propertyId) > 0 ? Number(req.query.propertyId) : null;
      const ofProperty = (item) => !propertyId || Number(item.propertyId) === propertyId;
      const arrivals = idsByDate(injectedDaysModel.arrivalsInRange(from, to));
      const departures = idsByDate(injectedDaysModel.departuresInRange(from, to));
      const breakfast = injectedBreakfastModel.breakfastByDate({ from, to, propertyId }) || {};
      const optionCards = injectedOptionCardsModel.cardsInRange({ from, to, propertyId }) || {};
      return res.json({
        from,
        to,
        today: current,
        days: windowDays(from, to, current).map((day) => {
          const arriving = cardsOf(stays(arrivals[day.date], read));
          const blocked = arriving.blocked.filter(ofProperty);
          return {
            ...day,
            // The Planning page renders the arrival card and the departure row only (rule 22).
            arrivals: arriving.cards.filter(ofProperty).map(toArrivalCard),
            departures: cardsOf(stays(departures[day.date], read)).cards.filter(ofProperty).map(toDepartureRow),
            ...(blocked.length ? { blocked } : {}),
            breakfast: breakfast[day.date] || null,
            optionCards: optionCards[day.date] || null,
          };
        }),
        alerts: injectedAlertsModel.alertsInRange({ from, to }),
      });
    },

    /**
     * GET /api/planning/breakfast?from=YYYY-MM-DD&to=YYYY-MM-DD
     *
     * Returns the per-day breakfast list for the requested window
     * (specs/options/breakfast-option-and-planning-card.md §3 + §4).
     *
     * Payload shape:
     *   { breakfastByDate: {
     *       'YYYY-MM-DD': {
     *         items: [{ reservationId, clientName, propertyName, persons,
     *                   coffee, tea, chocolate, milk, pastries, cereals, note }, ...],
     *         totalPersons: number,
     *       }, ...
     *     } }
     *
     * Empty `breakfastByDate` when no reservation contributes in the window. The model
     * applies the half-open `(startDate, endDate]` "présent le matin" rule, the
     * babies-excluded person count, and the property-default fallback. The client just
     * mounts the card and trusts the payload.
     */
    breakfastSummary(req, res) {
      const from = (req.query && req.query.from) || '';
      const to = (req.query && req.query.to) || '';
      if (!isIsoDate(from) || !isIsoDate(to)) {
        return res.status(400).json({ error: 'INVALID_DATE_RANGE', message: 'Période invalide.' });
      }
      if (from > to) {
        return res.status(400).json({ error: 'INVALID_DATE_RANGE', message: 'Période invalide.' });
      }
      const breakfastByDate = injectedBreakfastModel.breakfastByDate({ from, to });
      return res.json({ breakfastByDate });
    },

    /**
     * POST /api/planning/option-cards/done
     * Body: { reservationId, optionId, lineId?, date, time, done } — `lineId` names the stored line when the stay holds several of one article (rule 85).
     * Toggles the « préparé » flag of one occurrence (specs/options/option-planning-card.md §3.5).
     */
    setOptionCardDone(req, res) {
      const body = req.body || {};
      const reservationId = numeric(body.reservationId);
      const optionId = numeric(body.optionId);
      const date = asText(body.date);
      // A tick reads as INVALID_PAYMENT_FLAG does: `Boolean("false")` ticked the card
      // (specs/hosting/hosting-h2-account-security.md rule 68).
      if (!Number.isInteger(reservationId) || reservationId <= 0
        || !Number.isInteger(optionId) || optionId <= 0
        || (body.lineId != null && !(Number.isInteger(numeric(body.lineId)) && numeric(body.lineId) > 0))
        || !isIsoDate(date)
        || !isOptionalText(body.time)
        || (body.done !== undefined && !isFlag(body.done))) {
        return res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'Données invalides.' });
      }
      let result = injectedOptionCardsModel.setOccurrenceDone({
        reservationId, optionId, lineId: body.lineId == null ? undefined : numeric(body.lineId), date, time: asText(body.time), done: Boolean(body.done),
      });
      // A breakfast served without chosen mornings has a card every morning but no stored occurrence:
      // its flag is kept apart (specs/options/breakfast-option-planning-card.md, 2026-10-27 spec review).
      if (result && (result.error === 'NOT_FOUND' || result.error === 'OCCURRENCE_NOT_FOUND')) {
        const fallback = injectedBreakfastModel.setFallbackDone({ reservationId, optionId, date, done: Boolean(body.done) });
        if (fallback && !fallback.error) result = fallback;
      }
      if (result && result.error) {
        const status = result.error === 'NOT_FOUND' || result.error === 'OCCURRENCE_NOT_FOUND' ? 404 : 400;
        return res.status(status).json({ error: result.error });
      }
      return res.json(result);
    },
  };
}

module.exports = buildController();
module.exports.buildController = buildController;
