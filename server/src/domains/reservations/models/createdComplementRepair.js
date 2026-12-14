/**
 * What the totals of a stay prove its arrival complement to be (specs/sas/force-item-to-complement.md rule 18, spec review of
 * 2026-10-27). `insertReservation` once never wrote `complementAmount`: a stay created with a line routed to the complement stored 0
 * while the engine had already taken the line out of the acompte and the solde. The boot repair that healed such rows is pruned
 * (specs/tech/migrations-baseline.md); a devis stored before it kept its amount still converts with the amount its totals prove.
 */

const { roundMoneyOrZero: round2 } = require('../../../shared/money');

// What a row's own totals prove its arrival complement to be — the routed lines (+ the tax when
// routed) when they are exactly what the acompte and the solde leave uncollected — or null.
function provenComplementAmount(row) {
  const tax = Number(row.touristTaxInComplement || 0) === 1 ? Number(row.touristTaxTotal || 0) : 0;
  const routed = round2(Number(row.optionsTotal) + Number(row.customTotal) + Number(row.resourcesTotal) + tax);
  if (!(routed > 0)) return null;
  const uncollected = round2(Number(row.finalPrice || 0) + Number(row.touristTaxTotal || 0)
    - Number(row.depositAmount || 0) - Number(row.balanceAmount || 0));
  return uncollected === routed ? routed : null;
}

module.exports = { provenComplementAmount };
