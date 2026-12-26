/**
 * The split of a processor-priced cancellation-insurance line (specs/payments/cancellation-insurance.md rule 36).
 *
 * The guest pays ONE line (premium P + our margin M). For the VAT and the books it is two parts: the insurer's premium, a VAT-exempt
 * operation collected for the insurer (art. 261 C 2° CGI), and the margin, our revenue with its own VAT rate. The split is decided
 * here once, stored with the line when it is priced and frozen with it; every reader (quote VAT recap, sale detail, accounting cut,
 * invoice lines) reads the two parts from `partsOf`.
 *
 * Pure: no DB, no clock.
 */
const { toCents, roundHalfAway } = require('../../../shared/money');

/**
 * The stored split of a line being priced, or `{}`: a line already stored keeps its own (frozen with its price); a new line takes
 * the processor's, its premium shared in proportion of the line's amount to the whole-stay price (the shares of a composed stay).
 * `totalCents` is what the guest pays for the line, `priceCents` the processor's whole-stay price the line is a share of.
 */
function splitForLine({ totalCents, priceCents, locked, split }) {
  if (!(totalCents > 0)) return {};
  if (locked) {
    if (locked.insurancePremiumCents == null) return {};
    return {
      insurancePremiumCents: Math.min(totalCents, Math.max(0, Math.round(Number(locked.insurancePremiumCents)))),
      insuranceMarginVatRate: Number(locked.insuranceMarginVatRate) || 0,
    };
  }
  if (!split || !(priceCents > 0) || !Number.isFinite(Number(split.premium)) || Number(split.premium) < 0) return {};
  const premium = Math.min(totalCents, roundHalfAway((toCents(split.premium) * totalCents) / priceCents));
  return { insurancePremiumCents: premium, insuranceMarginVatRate: Number(split.marginVatRate) || 0 };
}

/**
 * The two parts of a line that carries a split: `{ premiumCents, marginCents, marginVatRate }`, or null for any other line. The
 * parts add up to `totalCents` to the cent.
 */
function partsOf(line, totalCents) {
  if (!line || line.insurancePremiumCents == null || !(totalCents > 0)) return null;
  const premiumCents = Math.min(totalCents, Math.max(0, Math.round(Number(line.insurancePremiumCents))));
  return { premiumCents, marginCents: totalCents - premiumCents, marginVatRate: Number(line.insuranceMarginVatRate) || 0 };
}

// The two VAT classes of the parts (the VAT component's `vatOf` resolves a rate through `vat.rate.<class>.hosted`): the premium is exempt, the margin
// carries its rate in its class name, so one cut handles lines of any rate.
const PREMIUM_CLASS = 'insurancePremium';
const marginClassOf = (rate) => `insuranceMargin@${Number(rate)}`;
const isMarginClass = (vatClass) => String(vatClass).startsWith('insuranceMargin@');
const isInsuranceClass = (vatClass) => vatClass === PREMIUM_CLASS || isMarginClass(vatClass);

/** The two tagged amounts `vatOf` cuts for the parts of a line (an empty part is left out); `extra` rides on both. */
function taggedParts(parts, extra = {}) {
  return [
    ...(parts.premiumCents > 0 ? [{ ...extra, amountCents: parts.premiumCents, vatClass: PREMIUM_CLASS }] : []),
    ...(parts.marginCents > 0 ? [{ ...extra, amountCents: parts.marginCents, vatClass: marginClassOf(parts.marginVatRate) }] : []),
  ];
}

/** A `settings` for `vatOf` that knows the rate of the insurance classes and defers the others to `base` (a provider with `get`, a plain object, or null). */
function withInsuranceRates(base) {
  return {
    get(key) {
      const match = /^vat\.rate\.(.+)\.hosted$/.exec(key);
      if (match && match[1] === PREMIUM_CLASS) return 0;
      if (match && isMarginClass(match[1])) return Number(match[1].slice(match[1].indexOf('@') + 1));
      if (!base) return undefined;
      return typeof base.get === 'function' ? base.get(key) : base[key];
    },
  };
}

module.exports = {
  splitForLine, partsOf, taggedParts, withInsuranceRates, isInsuranceClass, isMarginClass, PREMIUM_CLASS, marginClassOf,
};
