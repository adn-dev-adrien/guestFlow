/**
 * Meetch-derived guest pricing, declared to the core as its quote post-processor
 * (specs/plugins/meetch-cancellation-insurance.md §3.2 and §3.6; contract: specs/plugins/plugins-phase-3b-neat.md rules 1-7).
 *
 * The guest pays exactly Meetch's `pricing/compute` answer for the insured amount, the whole booking (rules 31-32): no
 * margin of ours. The operator's income is Meetch's commission, only read out on the card. Resolution ladder: fresh
 * cache (24 h) → live (5 s budget) → stale cache → null.
 */

const CACHE_FRESH_MS = 24 * 60 * 60 * 1000;
// After an outage Meetch is not asked again for this long: one bounded wait, not one per quote.
const BREAKER_MS = 60 * 1000;
const breakerOpenUntil = new Map();

// Only an outage opens the breaker: timeout, network error (no status), 429, 5xx. A 4xx on one amount says
// nothing about the next one.
const isOutage = (err) => !err || err.status === undefined || err.status === 429 || err.status >= 500;

function resetPriceBreaker() { breakerOpenUntil.clear(); }

const sdk = require('../sdk');
const { resolveBase } = require('./client');

const { roundMoney: round2, toCents: cents } = sdk.coreModule('money');

// What a 1 000 € booking costs the guest, and the commission Meetch pays on it (rule 32); null while the rate is unmeasured.
function commissionExample({ ratePercent, rateTaxes, commissionPercent } = {}, accommodation = 1000) {
  if (ratePercent === null || ratePercent === undefined) return null;
  const billed = round2((accommodation * ratePercent) / 100);
  const known = commissionPercent !== null && commissionPercent !== undefined && rateTaxes !== null && rateTaxes !== undefined;
  return { accommodation, billed, commission: known ? round2(((billed - rateTaxes) * commissionPercent) / 100) : null };
}

// Subscribing policies already sold needs the connection only (rule 3), not the pricing settings.
function connectionReady(cfg) {
  return Boolean(cfg && cfg.apiKey && cfg.productId && resolveBase(cfg));
}

// Guest pricing needs the whole connection AND a measured rate AND the notice link.
function pricingReady(cfg) {
  return Boolean(cfg && cfg.apiKey && cfg.productId && cfg.ratePercent !== null && cfg.ratePercent !== undefined
    && /^https:\/\//i.test(cfg.documentsUrl || '')
    && (cfg.environment !== 'production' || cfg.productionApiBase || process.env.MEETCH_API_BASE));
}

async function resolveLive({ cfg, cacheModel, getClient, now, logger }, insured) {
  const amountCents = cents(insured);
  const nowMs = now().getTime();
  const cached = cacheModel.getCachedPremium(cfg.environment, cfg.productId, amountCents);
  const age = cached ? nowMs - new Date(cached.fetchedAt).getTime() : Infinity;
  const finish = (premium) => (Number.isFinite(Number(premium)) && Number(premium) >= 0 ? round2(premium) : null);
  if (cached && age < CACHE_FRESH_MS) return finish(cached.premium);

  const breakerKey = `${cfg.environment}:${cfg.productId}`;
  if ((breakerOpenUntil.get(breakerKey) || 0) > nowMs) return cached ? finish(cached.premium) : null;
  try {
    const { price } = await getClient().computePricing(cfg.productId, insured);
    breakerOpenUntil.delete(breakerKey);
    cacheModel.storePremium(cfg.environment, cfg.productId, amountCents, price, new Date(nowMs).toISOString());
    return finish(price);
  } catch (err) {
    if (isOutage(err)) breakerOpenUntil.set(breakerKey, nowMs + BREAKER_MS);
    logger.warn(`[meetch] price failed (${err.message}); ${cached ? 'serving stale cache' : 'using the measured rate'}`);
    return cached ? finish(cached.premium) : null;
  }
}

/**
 * The quote post-processor: `priceSync` reads the cache only (saves), `priceLive` may call Meetch and warms the
 * cache (previews), `offer` is what the public block shows before the dates (`{ percent, documentsUrl }`).
 */
function createInsuranceProcessor({ settings, cacheModel, buildClient, now = () => new Date(), logger = console }) {
  // The contract's rate is flat: with no answer in the cache, the measured rate prices the line, so a save never leaves the
  // guest's line behind the premium the pass then declares (rule 33).
  const atMeasuredRate = (cfg, insured) => round2((insured * Number(cfg.ratePercent)) / 100);
  const ready = () => pricingReady(settings.config());
  const insuredOf = (snapshot) => Number(snapshot && snapshot.bookingAmount) || 0;
  // specs/payments/cancellation-insurance.md rule 36 — the price and its split: all premium, nothing of ours to tax.
  const answer = (premium) => (premium === null ? null : {
    cancellationInsurancePrice: premium, cancellationInsurancePremium: premium, cancellationInsuranceMarginVatRate: 0,
  });
  return {
    id: 'meetch',
    // Rules 31 and 33: the whole booking is insured, and the guest's line follows it after a payment.
    insuresBooking: true,
    followsPaidStay: true,
    isReady: ready,
    priceSync(snapshot) {
      const cfg = settings.config();
      if (!pricingReady(cfg)) return null;
      const insured = insuredOf(snapshot);
      if (insured <= 0) return answer(0);
      const cached = cacheModel().getCachedPremium(cfg.environment, cfg.productId, cents(insured));
      return answer(cached ? round2(cached.premium) : atMeasuredRate(cfg, insured));
    },
    async priceLive(snapshot) {
      const cfg = settings.config();
      if (!pricingReady(cfg)) return null;
      const insured = insuredOf(snapshot);
      if (insured <= 0) return answer(0);
      // Built only when the cache cannot answer.
      const getClient = () => buildClient({ environment: cfg.environment, apiKey: cfg.apiKey, productionApiBase: cfg.productionApiBase });
      return answer(await resolveLive({ cfg, cacheModel: cacheModel(), getClient, now, logger }, insured) ?? atMeasuredRate(cfg, insured));
    },
    offer() {
      const cfg = settings.config();
      if (!pricingReady(cfg)) return null;
      return { percent: cfg.ratePercent, documentsUrl: cfg.documentsUrl };
    },
  };
}

module.exports = {
  round2, commissionExample, pricingReady, connectionReady, createInsuranceProcessor,
  CACHE_FRESH_MS, BREAKER_MS, resetPriceBreaker,
};
