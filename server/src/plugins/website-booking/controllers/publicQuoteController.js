/**
 * Public quote controller (specs/site/public-api.md). Computes a quote through the EXISTING pricing
 * engine (calculateReservationQuote) — never reimplements pricing. Sanitizes input, forbids all
 * price-override fields, forces platform='direct', and returns the public quote projection plus an
 * `available` flag derived from consolidated availability.
 */

const sdk = require('../../sdk');

const db = sdk.coreModule('database');
const { calculateReservationQuote, computePercentOfStayAmount } = sdk.coreModule('pricing');
const articles = sdk.coreModule('articles');
const { getTodayIsoDate } = sdk.coreModule('reservationHelpers');
const { dayReached } = sdk.coreModule('stayClock');
const optionsModel = sdk.coreModule('optionsModel');
const resourcesModel = sdk.coreModule('resourcesModel');
const { hideUnoffered } = sdk.coreModule('resourceOffer');
const { isBabyBedResource } = sdk.coreModule('babyBedResource');
const { checkGuestCapacity, publicGuestCap } = sdk.coreModule('capacity');
const { validateStayInput, withHorizonMessages } = require('../publicInputValidation');
const {
  toPublicQuote, toPublicCancellationInsurance, toPublicOptionLimits, hasUnpricedNights,
} = require('../publicProjections');
const { computeBlockedDates, rangeHasBlockedNight } = require('./publicCatalogController');
const { stayTimesRefused } = sdk.coreModule('blockedDates');
const { publicSelectableOptions, dropInsuranceFromArrivalDay } = require('../publicSelectableOptions');
const { resolvePublicPaymentMode } = sdk.coreModule('publicPaymentMode');
const { mergePropertyDefaultsIntoPayload } = sdk.coreModule('propertyDefaultOptions');
const propertyOptionDefaultsModel = sdk.coreModule('propertyOptionDefaultsModel');
const paymentProviders = sdk.coreModule('paymentProviders');
const quotePostProcessors = sdk.coreModule('quotePostProcessors');
const { ok, failT, langOf } = sdk.coreModule('publicHttp');
const publicPrepaid = require('../publicPrepaid');
const publicPromo = require('../publicPromo');
const promoCodes = sdk.coreModule('promoCodes');
const prepaidSources = sdk.coreModule('prepaidSources');
const translationResolver = sdk.coreModule('translationResolver');
const { isPerPersonCardOption } = sdk.coreModule('mealPortions');
const { optionCounts } = sdk.coreModule('siteOptionLines');

// The website's quote — the engine on the direct channel with the property's default options — lives
// in the core, shared with the Google Vacation Rentals feed (specs/site/google-vacation-rentals-feed.md
// rule 4). Bound here to the modules this plugin reaches through the SDK.
const { buildEngineQuote } = sdk.coreModule('directQuote').createDirectQuote({
  db,
  calculateReservationQuote,
  getTodayIsoDate: () => getTodayIsoDate(),
  optionsModel,
  propertyOptionDefaultsModel,
  mergePropertyDefaultsIntoPayload,
  isPerPersonCardOption,
});

/**
 * Reject any option id the public catalogue does not offer for the property — not applicable, an
 * offered default, internal-only or negative-priced. Returns an error list or null.
 */
function checkOptionApplicability(propertyId, options) {
  if (!options.length) return null;
  const applicable = new Set(publicSelectableOptions(propertyId, { db, optionsModel }).map((o) => Number(o.id)));
  const errors = options
    .filter((o) => !applicable.has(Number(o.optionId)))
    .map((o) => ({ field: 'options', issue: `option ${o.optionId} is not available for this property` }));
  return errors.length ? errors : null;
}

/**
 * Reject any resource id that is not applicable to the property. Returns an error list or null.
 *
 * The cot is never a line here (fixed at the 2026-10-27 spec review): it is couchage, driven by
 * `babyBeds` and clamped to the cots free on the dates (public-api rule 8); ordered as a resource it bypassed
 * that cap.
 */
function checkResourceApplicability(propertyId, resources) {
  if (!resources || !resources.length) return null;
  // Phase 3c rule 18 — a resource sold by the hour is not on sale while no plugin offers it.
  const applicable = new Set(hideUnoffered(resourcesModel.list(propertyId))
    .filter((r) => !isBabyBedResource(r))
    .map((r) => Number(r.id)));
  const errors = resources
    .filter((r) => !applicable.has(Number(r.resourceId)))
    .map((r) => ({ field: 'resources', issue: `resource ${r.resourceId} is not available for this property` }));
  return errors.length ? errors : null;
}

/**
 * Cots free for the stay (specs/options/baby-bed-count-independent.md rules 3, 6, 7): the one bound of the
 * count. Clamps `value.babyBeds` to it, so a visitor never meets an error the stepper let them make,
 * and returns it for the quote to say.
 */
function clampBabyBeds(value) {
  // A property that accepts no baby (`maxBabies` 0 or unset, capacity.js) takes no cot either (rule 1).
  const property = db.prepare('SELECT maxBabies FROM read_properties WHERE id = ?').get(Number(value.propertyId));
  const acceptsCots = Boolean(property) && Number(property.maxBabies || 0) > 0;
  const { available } = resourcesModel.getBabyBedAvailability(value.propertyId, value.startDate, value.endDate, null);
  const bound = acceptsCots ? available : 0;
  value.babyBeds = Math.min(value.babyBeds, bound);
  return bound;
}

/**
 * The cancellation-insurance block of the quote (specs/payments/cancellation-insurance.md §3.3 rule 19).
 *
 * Priced for THIS stay whether or not the visitor selected it, so the site shows the real amount
 * beside the Oui/Non choice. The amount comes from the very same engine helper + assiette
 * (`cancellationInsuranceBase`) that prices the billed line, so the preview and the invoice cannot
 * diverge. A fixed-price insurance (`per_stay`, `per_person`…) is priced through the engine's own
 * multipliers instead.
 */
// A fixed-price insurance is priced by the Articles head's read, like every other line (pricing-components rules 10, 47).
function fixedInsuranceAmount(option, engineQuote) {
  const priced = articles.read({
    option, persons: Number(engineQuote.persons || 0), nights: Number(engineQuote.nights || 0), request: { quantity: 1 },
  });
  return priced ? priced.offeredFigures.totalPrice : 0;
}

function buildCancellationInsurance(input, engineQuote, insurancePrice, { lang = 'fr', translate = null } = {}) {
  const dynamicPrice = quotePostProcessors.dynamicInsurance();
  // A policy is bought before the arrival day (meetch rule 14): from that day the site offers none.
  if (dayReached(input.startDate, getTodayIsoDate())) return null;
  const option = optionsModel.getCancellationInsurance(Number(input.propertyId), { dynamicPrice });
  if (!option) return null;
  const optionId = Number(option.id);
  const selected = (input.options || []).some((o) => Number(o.optionId) === optionId);
  // Already priced by the engine when selected — reuse that exact line rather than re-deriving it.
  const line = (engineQuote.optionLines || []).find((l) => Number(l.optionId) === optionId);
  const amount = line
    ? Number(line.totalPrice || 0)
    : (insurancePrice !== null
      ? Number(insurancePrice.price)
      : (String(option.priceType) === 'percent_of_stay'
        ? computePercentOfStayAmount(option.price, engineQuote.cancellationInsuranceBase)
        : fixedInsuranceAmount(option, engineQuote)));
  return toPublicCancellationInsurance(option, {
    amount, selected, dynamicPrice, offer: quotePostProcessors.insuranceOffer(), lang, translate,
  });
}

/**
 * The portion caps this stay imposes (specs/site/site-meal-portions.md rule 7). The engine does not echo
 * the times it was given, so they come from the validated input, falling back to the property's own
 * default check-in / check-out — exactly what the engine itself used.
 */
function buildOptionLimits(input, engineQuote, lang = 'fr') {
  return toPublicOptionLimits({
    lang,
    options: optionsModel.listForProperty(Number(input.propertyId)),
    persons: Number(engineQuote.persons || 0),
    nights: Number(engineQuote.nights || 0),
    checkInTime: input.checkInTime,
    checkOutTime: input.checkOutTime,
    property: {
      defaultCheckIn: engineQuote.defaultCheckIn,
      defaultCheckOut: engineQuote.defaultCheckOut,
    },
  });
}

async function quote(req, res) {
  const lang = langOf(req);
  // One resolver for the whole quote: the lines, the insurance block and the portion hints all name
  // labels, and one catalogue read serves them all (specs/site/translation-catalogue.md rule 21).
  const translate = translationResolver.forLang(lang);
  const v = validateStayInput(req.body, {
    todayIso: sdk.coreModule('reservationHelpers').getTodayIsoDate(),
    horizonUntil: sdk.coreModule('bookingHorizon').lodgingHorizonUntil(),
  });
  if (!v.ok) return failT(res, req, 422, 'VALIDATION_FAILED', 'devisInvalid', withHorizonMessages(v.errors, lang));

  const optErrors = checkOptionApplicability(v.value.propertyId, v.value.options);
  if (optErrors) return failT(res, req, 422, 'VALIDATION_FAILED', 'optionUnavailable', optErrors);

  const resErrors = checkResourceApplicability(v.value.propertyId, v.value.resources);
  if (resErrors) return failT(res, req, 422, 'VALIDATION_FAILED', 'resourceUnavailable', resErrors);

  dropInsuranceFromArrivalDay(v.value, { optionsModel, todayIso: getTodayIsoDate() });
  const babyBedsAvailable = clampBabyBeds(v.value);

  let engineQuote = buildEngineQuote(v.value);
  if (engineQuote.error) {
    if (engineQuote.status === 404) return failT(res, req, 404, 'PROPERTY_NOT_FOUND', 'propertyNotFound');
    return failT(res, req, 422, 'VALIDATION_FAILED', 'quoteRefused', [{ field: 'quote', issue: engineQuote.error }]);
  }

  // Public-api rule 8 — the party within the property's capacity, checked like the booking request
  // checks it, on the property row the engine read (fixed at the 2026-10-27 spec review: a party over
  // capacity was quoted `available: true`).
  const property = engineQuote.property || {};
  if (checkGuestCapacity({ ...property, maxGuests: publicGuestCap(property) }, v.value)) {
    return failT(res, req, 409, 'OVER_CAPACITY', 'overCapacity');
  }

  // specs/site/promo-codes.md rules 5-8, 12 — a typed code is judged on this stay's discountable base and fills the stay's discount line; a refused code never fails the quote:
  // the stay stays priced without it and the refusal travels in `promoRefusal`, for the field to say.
  const judgedPromo = publicPromo.judge({
    code: publicPromo.read(req.body), engineInput: v.value, buildEngineQuote, visitor: req.visitor, lang, ref: publicPromo.ownRefOf(db, req.body.publicToken, v.value),
  });
  let stayInput = v.value;
  let discounted = null;
  if (judgedPromo.stayDiscount) {
    stayInput = { ...v.value, stayDiscount: judgedPromo.stayDiscount };
    discounted = buildEngineQuote(stayInput);
    if (discounted.error || discounted.stayDiscountError || !discounted.stayDiscount) {
      stayInput = v.value;
      discounted = null;
      judgedPromo.answer = promoCodes.unavailable(lang);
    }
  }
  // The insurance price a plugin sets for this stay (specs/plugins/plugins-phase-3b-neat.md rule 2), priced on what the guest really pays once the code is off
  // (specs/payments/cancellation-insurance.md rule 30), whether or not the visitor ticked it: the engine re-runs with it, so a selected line is billed at that
  // price and the engine stays the single pricing authority.
  const insurancePrice = await quotePostProcessors.livePrice({ engineInput: { db, ...stayInput }, quote: discounted || engineQuote });
  if (insurancePrice !== null) {
    stayInput = { ...stayInput, cancellationInsurancePriceOverride: insurancePrice.price, cancellationInsuranceSplit: insurancePrice.split };
    engineQuote = buildEngineQuote(stayInput);
  } else if (discounted) {
    engineQuote = discounted;
  }
  if (discounted && engineQuote.stayDiscount) judgedPromo.answer.discountCents = Math.round(Number(engineQuote.stayDiscount.amount) * 100);

  const blocked = computeBlockedDates(v.value.propertyId, v.value.startDate, v.value.endDate);
  // A night no season prices is not for sale (specs/site/booking-drawer-friction.md rule 10), whatever the
  // engine's fallback rate would make of it (`unpricedNights`, fixed at the 2026-10-27 audit).
  const available = !rangeHasBlockedNight(v.value.startDate, v.value.endDate, blocked)
    && !hasUnpricedNights(engineQuote);
  // Rule 24 — free nights, but times the house cannot take: the request's refusal, said before the form. Roostview
  // reads prices only and sends no time: it is not judged (specs/plugins/roostview-api-key.md rule 7).
  if (available && req.publicApiCaller !== 'roostview' && stayTimesRefused(v.value)) {
    return failT(res, req, 409, 'STAY_TIMES_UNAVAILABLE', 'stayTimesUnavailable');
  }

  // Server-decided payment mode: deposit only when the property opted in AND the deposit is positive.
  const paymentMode = resolvePublicPaymentMode(db, v.value.propertyId, Math.round(Number(engineQuote.depositAmount || 0) * 100));

  // SDK 2.33.0 (specs/gift-vouchers/gift-vouchers.md rules 36-38) — what a typed prepaid code is worth on this stay and what is left to pay
  // today, priced here and held by nothing: the request holds it. A refused code never fails the quote: the stay stays priced
  // and the refusal travels in `payment.prepaid.refused`, for the field to say.
  const prepaidInput = publicPrepaid.read(req.body);
  let prepaid = null;
  if (prepaidInput && prepaidInput.error) return failT(res, req, 400, 'PREPAID_UNAVAILABLE', 'prepaidUnavailable');
  if (prepaidInput) {
    const depositCents = Math.round(Number(engineQuote.depositAmount || 0) * 100);
    const balanceCents = Math.round(Number(engineQuote.balanceAmount || 0) * 100);
    const answer = prepaidSources.apply(null, prepaidInput, { capCents: depositCents + balanceCents, visitor: req.visitor, dryRun: true });
    if (answer.retryAfterSeconds) res.set('Retry-After', String(answer.retryAfterSeconds));
    prepaid = answer.ok
      ? publicPrepaid.projection(answer, publicPrepaid.amounts({
        mode: paymentMode, depositCents, balanceCents, heldCents: answer.heldCents,
      }))
      : { refused: publicPrepaid.refusal(answer) };
  }

  const publicQuote = toPublicQuote(engineQuote, {
    available, startDate: v.value.startDate, endDate: v.value.endDate, paymentMode,
    onlinePaymentReady: Boolean(paymentProviders.active()),
    cancellationInsurance: buildCancellationInsurance(v.value, engineQuote, insurancePrice, { lang, translate }),
    optionLimits: buildOptionLimits(v.value, engineQuote, lang),
    optionCounts: optionCounts({ options: publicSelectableOptions(v.value.propertyId, { db, optionsModel }), quote: engineQuote }),
    lang,
    translate,
  });
  publicQuote.babyBeds = { available: babyBedsAvailable };
  Object.assign(publicQuote, publicPromo.projection(judgedPromo));
  // Rule 10 — the target kinds a code is active for: the page shows its « Code promo » field only while its own kind is among them.
  publicQuote.promoCodeTargets = promoCodes.targets();
  if (prepaid) publicQuote.payment.prepaid = prepaid;
  // The means of payment a plugin lets the page offer beside the card, while it is live (the field the page shows).
  // A label the plugin wrote in French and this table does not know stays as written (site-english-version rule 60).
  // shortcut: keyed on gift-vouchers' French label (redemption.js LABEL), a rename there goes back to French; upgrade when a second prepaid kind needs an English twin.
  const PREPAID_LABEL_EN = { 'Bon cadeau': 'Gift voucher' };
  const kinds = prepaidSources.liveSources().map((source) => ({ kind: source.source, label: lang === 'en' ? (PREPAID_LABEL_EN[source.label] || source.label) : source.label }));
  if (kinds.length) publicQuote.payment.prepaidKinds = kinds;
  return ok(res, publicQuote);
}

module.exports = {
  quote, clampBabyBeds, buildEngineQuote, buildOptionLimits, checkOptionApplicability, checkResourceApplicability,
};
