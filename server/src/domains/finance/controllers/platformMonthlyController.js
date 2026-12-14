// « Plateformes par mois » (specs/accounting/platform-monthly-nights-and-revenue.md §4) — thin: query → model → respond.

const model = require('../models/platformMonthlyModel');

function getPlatformsMonthly(req, res) {
  const q = req.query || {};
  const result = model.getPlatformsMonthly({ exercice: q.exercice, logement: q.logement, rang: q.rang });
  // The dashboard context's refusal keeps its code (finance-dashboard-redesign.md rule 57).
  if (!result.ok) return res.status(result.status || 400).json({ error: result.error, ...(result.code ? { code: result.code } : {}) });
  return res.json(result.data);
}

module.exports = { getPlatformsMonthly };
