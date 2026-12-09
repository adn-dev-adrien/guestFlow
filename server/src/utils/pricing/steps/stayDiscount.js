/**
 * STEP stayDiscount — the stay discount line (specs/devis/devis-discount-line.md rules 1-9, 16).
 *
 * A line that has received money stays in the base (rule 2): the base never shrinks when a deposit is paid, so a stored percent keeps its
 * amount and a stored amount keeps being accepted. The shares (rule 7) are an allocation of revenue and VAT, never a re-pricing of a line.
 *
 * Judges the one discount typed on the stay (`stayDiscountRequest`: `{ mode, value, label }`) against its base — the accommodation
 * as priced (after « Prix ajusté » and the legacy percentage) plus the extra-guest surcharge plus the paid, not offered lines sold with
 * the stay, less the lines forced to the arrival complement (that moment collects them at their sold price) — and shares what it takes off over those items in cents (pricing-components rule 40). A refused request takes nothing off
 * and is answered as `stayDiscountError`. A platform sale never has one (rule 8).
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const { toCents, fromCents } = require('../money');
const { extraLineKey } = require('../storedLines');
const {
  allocateDiscount, coveredLines, validateStayDiscount, stayDiscountDisplayLabel, stayDiscountLabelOf,
} = require('../discounts');

const NO_SHARES = Object.freeze({ totalCents: 0, accommodationCents: 0, optionsCents: 0, resourcesCents: 0 });

const step = {
  id: 'stayDiscount',
  requires: [
    'accommodationAdjustedPrice', 'channel', 'extraGuestSurcharge', 'finalOptionLines', 'lineFacts', 'resourceLines',
    'stayDiscountRequest',
  ],
  provides: ['stayDiscount', 'stayDiscountError', 'stayDiscountShares'],
  apply(ctx) {
    const {
      accommodationAdjustedPrice, channel, extraGuestSurcharge, finalOptionLines, lineFacts, resourceLines, stayDiscountRequest,
    } = ctx;
    const none = { ...ctx, stayDiscount: null, stayDiscountError: null, stayDiscountShares: NO_SHARES };
    if (!stayDiscountRequest) return none;

    const typed = validateStayDiscount({ mode: stayDiscountRequest.mode, value: stayDiscountRequest.value, baseCents: 0 });
    if (!typed.request) return none;
    if (channel && channel.platformSale) {
      return { ...none, stayDiscountError: { code: 'STAY_DISCOUNT_PLATFORM', message: 'Pas de réduction sur le séjour pour une vente plateforme.' } };
    }

    const accommodationCents = Math.max(0, toCents(accommodationAdjustedPrice) + toCents(extraGuestSurcharge));
    const lines = [
      ...finalOptionLines.map((line, index) => ({ line, ref: `o${index}` })),
      ...resourceLines.map((line, index) => ({ line, ref: `r${index}` })),
    ].filter(({ line }) => Number(line.inComplement || 0) !== 1).map(({ line, ref }) => {
      const fact = lineFacts[extraLineKey(line)] || {};
      return {
        ref, totalCents: toCents(line.totalPrice), offered: Boolean(line.offered),
        source: fact.source, settledCents: 0, soldAt: fact.soldAt, id: fact.lineId,
      };
    });
    const baseCents = accommodationCents + coveredLines(lines).reduce((sum, line) => sum + Math.round(Number(line.totalCents)), 0);

    const judged = validateStayDiscount({ mode: stayDiscountRequest.mode, value: stayDiscountRequest.value, baseCents });
    if (judged.error) return { ...none, stayDiscountError: judged.error };
    if (judged.amountCents <= 0) return none;

    const split = allocateDiscount({
      discount: { target: 'all', amount: fromCents(judged.amountCents) },
      accommodation: fromCents(accommodationCents),
      lines,
    });
    const accommodationShare = accommodationCents - toCents(split.accommodation);
    const shareOf = (prefix) => split.lines.filter((entry) => entry.ref.startsWith(prefix)).reduce((sum, entry) => sum + entry.shareCents, 0);
    const shares = {
      totalCents: judged.amountCents,
      accommodationCents: accommodationShare,
      optionsCents: shareOf('o'),
      resourcesCents: shareOf('r'),
    };
    const label = stayDiscountLabelOf(stayDiscountRequest.label);
    const request = { mode: judged.request.mode, value: judged.request.value };
    return {
      ...ctx,
      stayDiscount: {
        ...request,
        label: label || null,
        displayLabel: stayDiscountDisplayLabel({ ...request, label }),
        amount: fromCents(judged.amountCents),
        base: fromCents(baseCents),
        shares: {
          accommodation: fromCents(shares.accommodationCents), options: fromCents(shares.optionsCents), resources: fromCents(shares.resourcesCents),
        },
      },
      stayDiscountError: null,
      stayDiscountShares: Object.freeze(shares),
    };
  },
};

module.exports = step;
