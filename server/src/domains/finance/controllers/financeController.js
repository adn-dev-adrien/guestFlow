// Finance controller — thin handlers: parse query → financeModel → respond.

const model = require('../models/financeModel');
const dashboard = require('../models/financeDashboardModel');
const bookingPace = require('../../reservations/models/bookingPaceModel');
const vatFranchise = require('../models/vatFranchiseModel');

// specs/accounting/finance-dashboard-redesign.md §4.3 — the whole page in one payload, and each tile's table.
const dashboardParams = (q) => ({
  fiscalYear: q.fiscalYear, period: q.period, month: q.month, from: q.from, to: q.to,
  propertyId: q.propertyId, until: q.until, scope: q.scope, recent: q.recent,
});

// specs/accounting/finance-dashboard-redesign.md rule 57 — a refusal may carry its code (`UNKNOWN_EXERCISE`).
const refusal = (res, result) => res.status(result.status || 400).json({ error: result.error, ...(result.code ? { code: result.code } : {}) });

function getDashboard(req, res) {
  const result = dashboard.getDashboard(dashboardParams(req.query));
  if (!result.ok) return refusal(res, result);
  return res.json(result.data);
}

function getDashboardDetail(req, res) {
  const result = dashboard.getDashboardDetail(req.params.tile, dashboardParams(req.query));
  if (!result.ok) return refusal(res, result);
  return res.json(result.data);
}

// specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 21-27 — « Versements à venir », grouped by client; `?recent=1` lists
// what arrived in the last 30 days. The same payload as the dashboard's `incoming` detail.
function getIncoming(req, res) {
  const result = dashboard.getDashboardDetail('incoming', dashboardParams(req.query));
  if (!result.ok) return refusal(res, result);
  return res.json(result.data);
}

// specs/pricing/booking-pace.md §4.3 — réservations à date vs l'an dernier, and one month's answer and curve (specs/pricing/booking-pace-readability.md §4.3).
function getPace(req, res) {
  const result = bookingPace.getPace({ propertyId: req.query.propertyId, metric: req.query.metric, horizon: req.query.horizon });
  if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
  return res.json(result.data);
}

function getPaceMonth(req, res) {
  const result = bookingPace.getPaceMonth(req.params.month, { propertyId: req.query.propertyId, metric: req.query.metric });
  if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
  return res.json(result.data);
}

// specs/accounting/vat-optional-mode.md rule 35 — the franchise threshold card; `{ applies: false }` outside the franchise.
function getVatFranchise(req, res) {
  res.json(vatFranchise.getFollowUp());
}

function goalContext(req, res) {
  res.json(model.getGoalContext());
}

function touristTax(req, res) {
  const result = model.getTouristTaxExtraction({ month: req.query.month });
  if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
  return res.json(result.data);
}

// specs/tourist-tax/tourist-tax-declared-checkbox.md §4.3 — tick / untick « Déclarée » for one reservation.
function setTouristTaxDeclared(req, res) {
  // specs/tourist-tax/tourist-tax-declared-checkbox.md rule 9 — `declared` is a boolean, `addedGuests` a boolean or absent.
  const body = req.body || {};
  if (typeof body.declared !== 'boolean' || (body.addedGuests !== undefined && typeof body.addedGuests !== 'boolean')) {
    return res.status(400).json({ error: 'Déclaration invalide : oui ou non attendu.' });
  }
  const result = model.setTouristTaxDeclared({
    reservationId: req.params.reservationId,
    declared: body.declared,
    addedGuests: Boolean(body.addedGuests),
    propertyId: body.propertyId == null ? null : body.propertyId,
  });
  if (!result.ok) return res.status(result.status || 400).json({ error: result.error, ...(result.code ? { code: result.code } : {}) });
  return res.json({ ok: true, declaredAt: result.data.declaredAt });
}

module.exports = { getVatFranchise, getDashboard, getDashboardDetail, getIncoming, getPace, getPaceMonth, goalContext, touristTax, setTouristTaxDeclared };
