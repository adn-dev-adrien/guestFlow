/**
 * The quote post-processor (specs/plugins/plugins-phase-3b-neat.md rules 1–6). A plugin declares it with
 * `ctx.quotePostProcessor`; the core builds the stay snapshot, asks it, and re-runs its own engine with
 * the answer. The engine stays pure and keeps freezing sold lines itself.
 *
 * Processor contract:
 *   id
 *   isReady()            → configured and usable
 *   priceSync(snapshot)  → { cancellationInsurancePrice } | null — cache only, no network
 *   priceLive(snapshot)  → Promise<{ cancellationInsurancePrice } | null> — may call out
 *   offer()              → { percent, documentsUrl } | null — optional: what the public block shows before the dates
 *                          (the insurance as a percentage of the stay, and the link to its information notice)
 *
 * The output is closed: the core reads `cancellationInsurancePrice` and, optionally, the two keys of its split (specs/payments/cancellation-insurance.md
 * rule 36) — `cancellationInsurancePremium` (the insurer's part of that price, euros, 0 ≤ premium ≤ price) and `cancellationInsuranceMarginVatRate` (the VAT rate
 * of the rest, the margin) — and nothing else. Without a premium the line is not split.
 */

const pricingReads = require('../models/pricingReadsModel');
const reservationsPort = require('../ports/reservations');
const { declared, anotherLive, active, dynamicInsurance } = require('./insuranceProcessorState');

const OUTPUT_KEY = 'cancellationInsurancePrice';
const SPLIT_KEYS = ['cancellationInsurancePremium', 'cancellationInsuranceMarginVatRate'];

// Rule 5 — the cancellation insurance is offered only while a live plugin prices it.
function insuranceOffered() {
  return Boolean(declared());
}

// Optional `offer()` of the ready processor: `{ percent, documentsUrl }` or null. Never throws.
function insuranceOffer() {
  const processor = active();
  if (!processor || typeof processor.offer !== 'function') return null;
  try {
    const offer = processor.offer();
    const percent = offer ? Number(offer.percent) : NaN;
    if (!Number.isFinite(percent) || percent < 0) return null;
    return { percent, documentsUrl: offer.documentsUrl ? String(offer.documentsUrl) : null };
  } catch {
    return null;
  }
}

// The fiche's caption of the insurance tile while a ready processor prices it: its static tariff (often 0)
// is not what the stay is billed (specs/payments/cancellation-insurance.md §6.2). Null otherwise.
function insuranceCaption() {
  if (!active()) return null;
  const offer = insuranceOffer();
  if (!offer) return 'Tarif calculé pour le séjour';
  return `${String(offer.percent).replace('.', ',')} % ${active().insuresBooking ? 'du séjour' : 'de l’hébergement'}`;
}

/**
 * The stay snapshot of a quote that is not (yet) a stored reservation. `totalAmount` EXCLUDES the
 * insurance line itself, so the premium never depends on whether the guest already ticked « Oui ».
 */
function buildQuoteSnapshot({ startDate, endDate, engineQuote, insuranceLineTotal = 0, propertyName = '', reservationRef = '' }) {
  return {
    startDate,
    endDate,
    nights: Number(engineQuote.nights || 0),
    guests: Number(engineQuote.persons || 0),
    // The processor prices what the guest really pays for the stay once every discount is off (the line excluded): the figure the insurer is later told (rule 30).
    accommodationAmount: Number(engineQuote.cancellationInsuredAmount ?? engineQuote.cancellationInsuranceBase ?? 0),
    // A processor that insures the whole booking (`insuresBooking`) reads this one.
    bookingAmount: Number(engineQuote.cancellationInsuredBookingAmount ?? 0),
    insuranceAmount: 0,
    totalAmount: Math.max(0, Number(engineQuote.totalStayPrice || 0) - Number(insuranceLineTotal || 0)),
    propertyName,
    reservationRef,
  };
}

function snapshotFor({ engineInput, quote }) {
  if (!engineInput || !engineInput.db || !quote || quote.error) return null;
  const { db } = engineInput;
  // Only a property that sells the insurance is priced: no call to the partner for the others.
  let insuranceOpt;
  try {
    insuranceOpt = pricingReads.insuranceOptionOfProperty(db, engineInput.propertyId);
  } catch {
    // A schema without per-property options (minimal test databases): every property sells it.
    insuranceOpt = pricingReads.firstInsuranceOption(db);
  }
  if (!insuranceOpt) return null;
  const lines = (quote.optionLines || []).filter((l) => Number(l.optionId) === Number(insuranceOpt.id));
  const property = pricingReads.propertyName(db, engineInput.propertyId);
  return buildQuoteSnapshot({
    startDate: engineInput.startDate,
    endDate: engineInput.endDate,
    engineQuote: quote,
    insuranceLineTotal: lines.reduce((sum, l) => sum + Number(l.totalPrice || 0), 0),
    propertyName: property ? String(property.name || '') : '',
  });
}

// Rule 1 — the price key and the two keys of its split, only finite amounts ≥ 0. → `{ price, split }` (`split` null without a valid premium), or null.
function priceFrom(processor, answer, logger) {
  if (answer == null) return null;
  const extra = Object.keys(answer).filter((k) => k !== OUTPUT_KEY && !SPLIT_KEYS.includes(k));
  if (extra.length) logger.warn(`[quote-post-processor:${processor.id}] ignored output ${extra.join(', ')}`);
  const price = Number(answer[OUTPUT_KEY]);
  if (answer[OUTPUT_KEY] == null || !Number.isFinite(price) || price < 0) {
    if (answer[OUTPUT_KEY] != null) logger.warn(`[quote-post-processor:${processor.id}] ignored non-amount ${answer[OUTPUT_KEY]}`);
    return null;
  }
  const [premiumKey, rateKey] = SPLIT_KEYS;
  const premium = Number(answer[premiumKey]);
  const rate = Number(answer[rateKey]);
  const valid = answer[premiumKey] != null && Number.isFinite(premium) && premium >= 0 && premium <= price
    && answer[rateKey] != null && Number.isFinite(rate) && rate >= 0 && rate < 100;
  if (!valid && (answer[premiumKey] != null || answer[rateKey] != null)) logger.warn(`[quote-post-processor:${processor.id}] ignored split (premium ${answer[premiumKey]}, VAT rate ${answer[rateKey]})`);
  return { price, split: valid ? { premium, marginVatRate: rate } : null };
}

// specs/payments/cancellation-insurance.md rule 8: the sold line follows the stay while no money is engaged (the insurer bills the real amount, so the
// guest's line must follow it); the first payment freezes it, unless the processor declares `followsPaidStay`: its line then follows until the arrival day
// (meetch rule 33), keeping what its receipts captured. A devis keeps its price lock. Without a priced answer (cold cache) the stored line stays.
function followingStay(engineInput) {
  if (!engineInput.bookingId || !engineInput.db) return engineInput;
  const processor = active();
  let unpaid;
  let paidButFollowing = false;
  try {
    unpaid = reservationsPort.isUnpaidReservation(engineInput.db, engineInput.bookingId);
    paidButFollowing = !unpaid && Boolean(processor && processor.followsPaidStay)
      && reservationsPort.isStoredReservationBeforeArrival(engineInput.db, engineInput.bookingId, engineInput.startDate);
  } catch { return engineInput; }
  if (!unpaid && !paidButFollowing) return engineInput;
  const insuranceOpt = pricingReads.insuranceOptionOfProperty(engineInput.db, engineInput.propertyId);
  if (!insuranceOpt || !Array.isArray(engineInput.lockedOptionLines)) return engineInput;
  const isInsurance = (line) => Number(line.optionId) === Number(insuranceOpt.id);
  // Only a line sold on these terms (all premium) follows once paid: one sold with a margin, or before the split, keeps what was agreed.
  const soldAtPremium = (line) => line.insurancePremiumCents != null && Number(line.insurancePremiumCents) === Math.round(Number(line.totalPrice || 0) * 100);
  return {
    ...engineInput,
    lockedOptionLines: paidButFollowing
      ? engineInput.lockedOptionLines.map((line) => (isInsurance(line) && soldAtPremium(line) ? { ...line, followsProcessor: true } : line))
      : engineInput.lockedOptionLines.filter((line) => !isInsurance(line)),
  };
}

function rerun({ engineInput, quote, calculate, price }) {
  if (price === null) return quote;
  const repriced = calculate({ ...followingStay(engineInput), cancellationInsurancePriceOverride: price.price, cancellationInsuranceSplit: price.split });
  return repriced.error ? quote : repriced;
}

/**
 * The insurance price the processor sets for this stay, `{ price, split }` (split null without a premium), or null. `engineInput` needs `db`,
 * `propertyId`, `startDate`, `endDate`; `quote` is the engine's first run. Never throws.
 */
async function livePrice({ engineInput, quote, logger = console }) {
  const processor = active();
  if (!processor) return null;
  const snapshot = snapshotFor({ engineInput, quote });
  if (!snapshot) return null;
  try {
    return priceFrom(processor, await processor.priceLive(snapshot), logger);
  } catch (err) {
    logger.error(`[quote-post-processor:${processor.id}] ${err.message}`);
    return null;
  }
}

function syncPrice({ engineInput, quote, logger = console }) {
  const processor = active();
  if (!processor) return null;
  const snapshot = snapshotFor({ engineInput, quote });
  if (!snapshot) return null;
  try {
    return priceFrom(processor, processor.priceSync(snapshot), logger);
  } catch (err) {
    logger.error(`[quote-post-processor:${processor.id}] ${err.message}`);
    return null;
  }
}

/** Saves: cache-only resolution. The quote unchanged when nothing applies or the plugin fails. */
function applySync({ engineInput, quote, calculate, logger = console }) {
  return rerun({ engineInput, quote, calculate, price: syncPrice({ engineInput, quote, logger }) });
}

/** Previews: live resolution, which warms whatever cache the sync path then reads. */
async function applyLive({ engineInput, quote, calculate, logger = console }) {
  return rerun({ engineInput, quote, calculate, price: await livePrice({ engineInput, quote, logger }) });
}

module.exports = {
  declared, active, anotherLive, insuranceOffered, dynamicInsurance, insuranceOffer, insuranceCaption, livePrice, syncPrice, applySync, applyLive, buildQuoteSnapshot, snapshotFor,
};
