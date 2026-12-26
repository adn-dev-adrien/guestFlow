/**
 * Meetch-derived guest pricing, declared to the core as its quote post-processor
 * (specs/plugins/meetch-cancellation-insurance.md §3.2; contract: specs/plugins/plugins-phase-3b-neat.md rules 1-7).
 *
 * Guest price = round2(premium + insuredAmount × marginPoints / 100), the premium being Meetch's own
 * `pricing/compute` answer for the insured amount (the accommodation only). Cents, no rounding up: the displayed
 * percentage must be true. Resolution ladder: fresh cache (24 h) → live (5 s budget) → stale cache → null.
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
const { DEFAULT_MARGIN_VAT_RATE } = require('./settingsStore');

const { roundMoney: round2, toCents: cents } = sdk.coreModule('money');

function validMargin(m) {
  return m !== null && m !== undefined && m !== '' && Number.isFinite(Number(m)) && Number(m) >= 0 && Number(m) <= 20;
}

/** Cents-accurate guest price, or null when the margin is absent or an input is not an amount. */
function guestPrice(premium, insuredAmount, marginPoints) {
  if (!validMargin(marginPoints)) return null;
  const p = Number(premium);
  const a = Number(insuredAmount);
  if (!Number.isFinite(p) || p < 0 || !Number.isFinite(a) || a < 0) return null;
  return round2(p + (a * Number(marginPoints)) / 100);
}

/** Total percentage billed to the guest, or null while the rate is unmeasured or the margin absent. */
function totalPercent(ratePercent, marginPoints) {
  if (ratePercent === null || ratePercent === undefined || !validMargin(marginPoints)) return null;
  return round2(Number(ratePercent) + Number(marginPoints));
}

/** The worked example of the card: a 1 000 € accommodation. */
function workedExample(ratePercent, marginPoints, accommodation = 1000) {
  if (totalPercent(ratePercent, marginPoints) === null) return null;
  const premium = round2((accommodation * ratePercent) / 100);
  const margin = round2((accommodation * marginPoints) / 100);
  return { accommodation, billed: round2(premium + margin), premium, margin };
}

// Subscribing policies already sold needs the connection only (rule 3), not the pricing settings.
function connectionReady(cfg) {
  return Boolean(cfg && cfg.apiKey && cfg.productId && resolveBase(cfg));
}

// Guest pricing needs the whole connection AND a measured rate AND a margin AND the notice link.
function pricingReady(cfg) {
  return Boolean(cfg && cfg.apiKey && cfg.productId && cfg.ratePercent !== null && cfg.ratePercent !== undefined
    && validMargin(cfg.marginPoints) && /^https:\/\//i.test(cfg.documentsUrl || '')
    && (cfg.environment !== 'production' || cfg.productionApiBase || process.env.MEETCH_API_BASE));
}

async function resolveLive({ cfg, cacheModel, getClient, now, logger }, insured) {
  const amountCents = cents(insured);
  const nowMs = now().getTime();
  const cached = cacheModel.getCachedPremium(cfg.environment, cfg.productId, amountCents);
  const age = cached ? nowMs - new Date(cached.fetchedAt).getTime() : Infinity;
  const finish = (premium) => {
    const price = guestPrice(premium, insured, cfg.marginPoints);
    return price === null ? null : { price, premium: round2(premium) };
  };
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
    logger.warn(`[meetch] price failed (${err.message}); ${cached ? 'serving stale cache' : 'falling back to static tariff'}`);
    return cached ? finish(cached.premium) : null;
  }
}

/**
 * The quote post-processor: `priceSync` reads the cache only (saves), `priceLive` may call Meetch and warms the
 * cache (previews), `offer` is what the public block shows before the dates (`{ percent, documentsUrl }`).
 */
function createInsuranceProcessor({ settings, cacheModel, buildClient, now = () => new Date(), logger = console }) {
  const ready = () => pricingReady(settings.config());
  const insuredOf = (snapshot) => Number(snapshot && snapshot.accommodationAmount) || 0;
  // specs/payments/cancellation-insurance.md rule 36 — the price and its split: Meetch's premium, and the VAT rate of our margin (the plugin's setting).
  const answer = (priced, cfg) => (priced === null ? null : {
    cancellationInsurancePrice: priced.price,
    cancellationInsurancePremium: Math.min(priced.premium, priced.price),
    cancellationInsuranceMarginVatRate: Number.isFinite(Number(cfg.marginVatRate)) ? Number(cfg.marginVatRate) : DEFAULT_MARGIN_VAT_RATE,
  });
  return {
    id: 'meetch',
    isReady: ready,
    priceSync(snapshot) {
      const cfg = settings.config();
      if (!pricingReady(cfg)) return null;
      const insured = insuredOf(snapshot);
      if (insured <= 0) return answer({ price: 0, premium: 0 }, cfg);
      const cached = cacheModel().getCachedPremium(cfg.environment, cfg.productId, cents(insured));
      const price = cached ? guestPrice(cached.premium, insured, cfg.marginPoints) : null;
      return price === null ? null : answer({ price, premium: round2(cached.premium) }, cfg);
    },
    async priceLive(snapshot) {
      const cfg = settings.config();
      if (!pricingReady(cfg)) return null;
      const insured = insuredOf(snapshot);
      if (insured <= 0) return answer({ price: 0, premium: 0 }, cfg);
      // Built only when the cache cannot answer.
      const getClient = () => buildClient({ environment: cfg.environment, apiKey: cfg.apiKey, productionApiBase: cfg.productionApiBase });
      return answer(await resolveLive({ cfg, cacheModel: cacheModel(), getClient, now, logger }, insured), cfg);
    },
    offer() {
      const cfg = settings.config();
      if (!pricingReady(cfg)) return null;
      return { percent: totalPercent(cfg.ratePercent, cfg.marginPoints), documentsUrl: cfg.documentsUrl };
    },
  };
}

module.exports = {
  round2, guestPrice, totalPercent, workedExample, validMargin, pricingReady, connectionReady, createInsuranceProcessor,
  CACHE_FRESH_MS, BREAKER_MS, resetPriceBreaker,
};
