// « À vérifier » of the Suivi financier (specs/accounting/finance-data-checks.md §4.3) — thin: query → model → respond.

const model = require('../models/financeDataChecksModel');

function getDataChecks(req, res) {
  const result = model.getDataChecks({ fiscalYear: req.query.fiscalYear, propertyId: req.query.propertyId });
  if (!result.ok) return res.status(result.status || 400).json({ error: result.error, ...(result.code ? { code: result.code } : {}) });
  return res.json(result.data);
}

// PATCH /finance/data-checks/tourist-tax-missing/:reservationId { accepted: boolean } — rule 24.
function setTouristTaxMissingAccepted(req, res) {
  const body = req.body || {};
  if (typeof body.accepted !== 'boolean') return res.status(400).json({ error: 'Choix invalide : oui ou non attendu.' });
  const result = model.setTouristTaxMissingAccepted({ reservationId: req.params.reservationId, accepted: body.accepted });
  if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
  return res.json({ ok: true, accepted: result.data.accepted });
}

module.exports = { getDataChecks, setTouristTaxMissingAccepted };
