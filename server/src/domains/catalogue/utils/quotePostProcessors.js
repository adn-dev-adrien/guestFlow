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
 * The output is closed: the core reads `cancellationInsurancePrice` and nothing else.
 */

const pricingReads = require('../models/pricingReadsModel');
const reservationsPort = require('../ports/reservations');
const { registry } = require('../../settings/ports/pluginHost');

const OUTPUT_KEY = 'cancellationInsurancePrice';

// The processor of a live plugin, ready or not. Its mere presence is what offers the insurance (P13).
function declared() {
  const record = registry.all().find((r) => r.quotePostProcessor && registry.isLive(r.id));
  return record ? record.quotePostProcessor : null;
}

// A live plugin other than `id` that declares a processor (Meetch's card warns about it).
function anotherLive(id) {
  return registry.all().some((r) => r.id !== id && r.quotePostProcessor && registry.isLive(r.id));
}

function active() {
  const processor = declared();
  if (!processor) return null;
  try {
    return processor.isReady() ? processor : null;
  } catch {
    return null;
  }
}

// Rule 5 — the cancellation insurance is offered only while a live plugin prices it.
function insuranceOffered() {
  return Boolean(declared());
}

// Rule 2 — a live, ready processor prices the insurance: the public label says « calculé pour vos dates ».
function dynamicInsurance() {
  return Boolean(active());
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
  return offer ? `${String(offer.percent).replace('.', ',')} % de l’hébergement` : 'Tarif calculé pour le séjour';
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

// Rule 1 — only the one key, only a finite amount ≥ 0.
function priceFrom(processor, answer, logger) {
  if (answer == null) return null;
  const extra = Object.keys(answer).filter((k) => k !== OUTPUT_KEY);
  if (extra.length) logger.warn(`[quote-post-processor:${processor.id}] ignored output ${extra.join(', ')}`);
  const price = Number(answer[OUTPUT_KEY]);
  if (answer[OUTPUT_KEY] == null || !Number.isFinite(price) || price < 0) {
    if (answer[OUTPUT_KEY] != null) logger.warn(`[quote-post-processor:${processor.id}] ignored non-amount ${answer[OUTPUT_KEY]}`);
    return null;
  }
  return price;
}

// specs/payments/cancellation-insurance.md rule 8: the sold line follows the stay while no money is engaged (the insurer bills the real amount, so the
// guest's line must follow it); the first payment freezes it. A devis keeps its price lock. Without a priced answer (cold cache) the stored line stays.
function followingStay(engineInput) {
  if (!engineInput.bookingId || !engineInput.db) return engineInput;
  let unpaid;
  try { unpaid = reservationsPort.isUnpaidReservation(engineInput.db, engineInput.bookingId); } catch { return engineInput; }
  if (!unpaid) return engineInput;
  const insuranceOpt = pricingReads.insuranceOptionOfProperty(engineInput.db, engineInput.propertyId);
  if (!insuranceOpt || !Array.isArray(engineInput.lockedOptionLines)) return engineInput;
  return { ...engineInput, lockedOptionLines: engineInput.lockedOptionLines.filter((l) => Number(l.optionId) !== Number(insuranceOpt.id)) };
}

function rerun({ engineInput, quote, calculate, price }) {
  if (price === null) return quote;
  const repriced = calculate({ ...followingStay(engineInput), cancellationInsurancePriceOverride: price });
  return repriced.error ? quote : repriced;
}

/**
 * The insurance unit price the processor sets for this stay, or null. `engineInput` needs `db`,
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
