/**
 * What names the arrival complement's auto-gap on a stored stay (specs/sas/arrival-complement-gap-lines.md rule 1): the per-line gap of its
 * billed lines against what the acompte and the solde captured (catalogue `gapBasis`), read from the rows `getByIdWithDetails` loads.
 * Attached to the loaded stay as `complementGapBasis`; `arrivalComplementDetailFromReservation` itemises the gap with it.
 *
 * A complement already collected is never re-itemised (rule 8, the books' frozen split speaks for it): no basis. The engine builds the same
 * basis from its live lines (`pricing/utils/pricing/steps/settlement.js`), through the same catalogue function.
 */
const { buildPerLineData } = require('./storedMoneySplit');
const { allLines, refundedBackOf } = require('./complementPaidSplit');
const { extraLineKey } = require('../../pricing/utils/midStayExtras');
const { gapBasis, extraGuestFactsOf } = require('../../catalogue/utils/complementGapLines');
const { toCents } = require('../../../shared/money');

function parseTariff(raw) {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

// The unit price a line of an article was sold at, when every stored line of that article agrees on it: the gap reads « k × unit » only then.
function unitPriceByKey(reservation) {
  const units = new Map();
  for (const line of [...(reservation.options || []), ...(reservation.resources || [])]) {
    const key = extraLineKey(line);
    if (!key) continue;
    const unit = Number(line.unitPrice);
    units.set(key, units.has(key) && units.get(key) !== unit ? null : unit);
  }
  return units;
}

/**
 * @param {object} db
 * @param {object} reservation the stay as `getByIdWithDetails` builds it (`touristTaxInComplementAmount` set, options and resources loaded)
 * @returns {object | null} the catalogue's gap basis, or null when the complement is collected or nothing was captured
 */
function complementGapBasisOf(db, reservation) {
  if (!reservation || Number(reservation.complementPaid || 0) === 1) return null;
  // No auto-gap before the plan is paid: skip the per-line reads on every other load.
  if (Number(reservation.depositPaid || 0) !== 1 && Number(reservation.balancePaid || 0) !== 1 && !(Number(reservation.installmentsPaidAmount || 0) > 0)) return null;
  const perLine = buildPerLineData(db, reservation);
  if (!perLine.hasContribs) return null;
  const units = unitPriceByKey(reservation);
  const lines = allLines(db, perLine).map((line) => {
    const unit = units.get(extraLineKey(line));
    return unit > 0 ? { ...line, unitPrice: unit } : line;
  });
  const persons = (Number(reservation.adults || 1) || 1) + (Number(reservation.children || 0) || 0) + (Number(reservation.teens || 0) || 0);
  return gapBasis({
    lines,
    midStayByKey: perLine.midStayByKey,
    keyOf: extraLineKey,
    accommodation: {
      currentTtc: perLine.accommodationTtcCurrent,
      acompteContribTtc: reservation.accommodationAcompteContribTtc,
      soldeContribTtc: reservation.accommodationSoldeContribTtc,
    },
    tax: {
      currentCents: toCents(Number(reservation.touristTaxTotal || 0) - Number(reservation.touristTaxInComplementAmount || 0)),
      contribCents: toCents(Number(reservation.touristTaxAcompteContribTtc || 0) + Number(reservation.touristTaxSoldeContribTtc || 0)),
      rateCents: toCents(reservation.touristTaxRate),
    },
    extraGuest: extraGuestFactsOf({ tariff: parseTariff(reservation.tariffSnapshot), persons }),
    nights: Array.isArray(reservation.nights) ? reservation.nights.length : 0,
    hasContribs: true,
    refundedBack: refundedBackOf(db, reservation.id),
  });
}

module.exports = { complementGapBasisOf, parseTariff };
