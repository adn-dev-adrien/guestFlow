/**
 * Is the price a platform sold a stay at far from the « Prix plateformes » grid of that channel?
 * (specs/payments/reservation-payment-ledger.md §3.8, rules 58-61 and 63.)
 *
 * Our own tariff always differs from what a platform charges — the platform's price is the grid, grossed
 * up by its commission — so comparing with the tariff would fire on every platform stay. Comparing with
 * the grid of THAT channel fires only when the channel is not listed at what the grid says: a season left
 * at another season's price, a missing extra-guest price or cleaning fee, a promotion stacked on another.
 *
 * Pure: the caller hands over the quote, the seasons, the grid (`propertiesModel.platformPrices`) and the
 * journal answer; the numbers it prints are the numbers the grid displays.
 */

const { isDirectChannel } = require('../../calendar/utils/platformNameFormat');
const { matchNightRule, calculateBaseStayPrice } = require('./pricing');
const { platformLinesTotal } = require('./pricing/platformPrice');
const { dayReached } = require('../../../shared/stayClock');

const BELOW_PERCENT = -15;
const ABOVE_PERCENT = 25;
const MIN_GAP_EUR = 30;

const { roundMoney: cents } = require('../../../shared/money');

// The sale's saved nights, against what today's seasons price for the same dates. They differ when the
// tariff moved since the sale — or when the sale was priced on the 100 € fallback of a night no season
// covered yet — and the grid then describes a tariff the guest never saw.
function nightsMatchToday(nights, rules, startDate, endDate) {
  const fresh = calculateBaseStayPrice(rules, startDate, endDate).nightlyBreakdown;
  return fresh.length === nights.length
    && fresh.every((night, index) => Math.abs(Number(night.price) - Number(nights[index].price)) < 0.005);
}

function seasonRatio(billed, grid) {
  return Number(billed) > 0 && Number.isFinite(Number(grid)) ? Number(grid) / Number(billed) : null;
}

/**
 * @param {object} p
 * @param {object} p.quote                 the live quote (`platformGrossAmount`, `accommodationAdjustedPrice`,
 *                                         `extraGuestInBrutSurcharge`, `nightlyBreakdown`, `unpricedNights`)
 * @param {{kind: string, startDate: string, endDate: string, platform: string, propertyId: number}} p.stay
 * @param {boolean} p.nightsReplayed       the nights come from the sale's stored snapshot
 * @param {() => {rules: Array, property: {extraGuestPrice?: number}, grid: {platforms: Array, seasons: Array},
 *            tariffChangedSinceBooking: boolean}} p.loadContext
 *        read only once the cheap guards pass, so a direct stay costs nothing: the property's
 *        `pricing_rules` rows, `propertiesModel.platformPrices(propertyId)` and the journal's answer
 *        (an event dated after the booking date)
 * @param {string} p.today                 YYYY-MM-DD
 * @returns {null | {platformLabel, paid, expected, gap, gapPercent, direction, gridPath}}
 */
function platformPriceCheck({
  quote, stay, nightsReplayed, loadContext, today,
}) {
  if (!quote || !stay || stay.kind !== 'reservation') return null;
  if (!stay.startDate || dayReached(stay.startDate, today)) return null;
  if (!stay.platform || isDirectChannel(stay.platform)) return null;
  if (quote.platformGrossAmount == null || !(Number(quote.platformGrossAmount) > 0)) return null;
  if (Array.isArray(quote.unpricedNights) && quote.unpricedNights.length > 0) return null;

  const {
    rules, property = {}, grid, tariffChangedSinceBooking,
  } = loadContext();
  if (!nightsReplayed && tariffChangedSinceBooking) return null;

  const platformKey = String(stay.platform).trim().toLowerCase();
  const channel = (grid?.platforms || []).find((p) => String(p.name || '').trim().toLowerCase() === platformKey);
  if (!channel || !(Number(channel.commissionPercent) < 100)) return null;

  // What the brut carries beside the accommodation, at the stay's own price (not collected on arrival).
  const extrasInBrut = platformLinesTotal([...(quote.optionLines || []), ...(quote.resourceLines || [])]);

  const seasonsById = new Map((grid.seasons || []).map((s) => [s.ruleId, s]));
  const nights = Array.isArray(quote.nightlyBreakdown) ? quote.nightlyBreakdown : [];
  if (nights.length === 0) return null;
  if (nightsReplayed && !nightsMatchToday(nights, rules, stay.startDate, stay.endDate)) return null;

  let expected = 0;
  const extraRatios = [];
  for (const night of nights) {
    const { matchedRule } = matchNightRule(rules, night.date);
    const season = matchedRule && seasonsById.get(matchedRule.id);
    const ratio = season ? seasonRatio(matchedRule.pricePerNight, season.byPlatform?.[channel.id]) : null;
    if (ratio == null) return null;
    expected += Number(night.price || 0) * ratio;
    const extraBilled = matchedRule.extraGuestPrice != null ? matchedRule.extraGuestPrice : property.extraGuestPrice;
    const extraRatio = seasonRatio(extraBilled, season.extraGuestByPlatform?.[channel.id]);
    if (extraRatio != null) extraRatios.push(extraRatio);
  }

  const surcharge = Number(quote.extraGuestInBrutSurcharge || 0);
  if (surcharge > 0) {
    const extraRatio = extraRatios.length
      ? extraRatios.reduce((sum, r) => sum + r, 0) / extraRatios.length
      : 1;
    expected += surcharge * extraRatio;
  }
  expected += Number(channel.cleaningFee || 0);

  expected = cents(expected);
  if (!(expected > 0)) return null;
  const judge = (paid) => {
    const gap = cents(paid - expected);
    const gapPercent = (gap / expected) * 100;
    const outOfBand = gapPercent < BELOW_PERCENT || gapPercent > ABOVE_PERCENT;
    return outOfBand && Math.abs(gap) >= MIN_GAP_EUR ? { paid, gap, gapPercent } : null;
  };

  // No flag tells a « Ménage » option from the channel's cleaning fee, and a stay may carry both for one
  // chore. With such a fee on the grid the stay is read twice — the extras taken out of what was paid, and
  // left in — and only a gap that shows in both, on the same side, is an error.
  const paid = cents(Number(quote.accommodationAdjustedPrice || 0) + surcharge);
  const reading = judge(paid);
  if (!reading) return null;
  if (Number(channel.cleaningFee || 0) > 0 && extrasInBrut > 0) {
    const withExtras = judge(cents(paid + extrasInBrut));
    if (!withExtras || Math.sign(withExtras.gap) !== Math.sign(reading.gap)) return null;
  }
  const { gap, gapPercent } = reading;

  return {
    platformLabel: channel.name,
    paid,
    expected,
    gap,
    gapPercent: Math.round(gapPercent * 10) / 10,
    direction: gap < 0 ? 'below' : 'above',
    gridPath: `/properties/${stay.propertyId}/pricing-seasons`,
  };
}

module.exports = { platformPriceCheck, BELOW_PERCENT, ABOVE_PERCENT, MIN_GAP_EUR };
