/**
 * Public booking-request controller (specs/site/public-api.md). The only public write. Creates a
 * PENDING record — a draft devis flagged requestOrigin='public' — never a confirmed reservation.
 *
 * Flow: validate → honeypot → option applicability → property/capacity → server-side availability +
 * min-nights re-check (via the pricing engine) → resolve-or-create client by email → create the
 * draft devis (reuses devisModel, which reruns the engine for the persisted pricing) → mark origin.
 *
 * CGV (specs/reservations/terms-acceptance-record.md §3.4): the request must carry the CURRENT published version the
 * guest ticked; the acceptance is written in the same transaction as the client and the devis, with the
 * server clock and the visitor the proxy relayed (req.visitor, ../visitorContext.js).
 */

const sdk = require('../../sdk');

const db = sdk.coreModule('database');
const clientsModel = sdk.coreModule('clientsModel');
const devisModel = sdk.coreModule('devisModel');
const notificationService = sdk.coreModule('notificationService');
const settings = require('../settings');
const termsModel = sdk.coreModule('termsModel');
const { validateStayInput, validateGuest, validateAttribution, cleanFreeText, withFieldMessages, withHorizonMessages } = require('../publicInputValidation');
const { classifyAttribution } = sdk.coreModule('attributionChannel');
const { checkGuestCapacity, publicGuestCap } = sdk.coreModule('capacity');
const { generateToken, tokensMatch } = sdk.coreModule('publicDevisToken');
const { computeBlockedDates, rangeHasBlockedNight } = require('./publicCatalogController');
const { stayTimesRefused } = sdk.coreModule('blockedDates');
const { buildEngineQuote, clampBabyBeds, checkOptionApplicability, checkResourceApplicability } = require('./publicQuoteController');
const { stayRuleBreach, hasUnpricedNights } = require('../publicProjections');
const optionsModel = sdk.coreModule('optionsModel');
const { engineOptionLine } = sdk.coreModule('siteOptionLines');
// The engine's lines of the visitor's option lines: the count of the bath linen and the bathrobe rides along (specs/linen/bathrobe-stay-option.md rules 6-7).
const siteLines = (propertyId, lines) => {
  const catalogue = optionsModel.listForProperty(Number(propertyId));
  return lines.map((o) => engineOptionLine(o, catalogue.find((x) => Number(x.id) === Number(o.optionId))));
};
const { isPerPersonCardOption, portionCap, portionWording } = sdk.coreModule('mealPortions');
const { ok, fail, failT, langOf, langStated } = sdk.coreModule('publicHttp');
const { labels } = sdk.coreModule('publicLabels');
const requestStore = require('../requestStore');
const quoteMail = require('../quoteMail');
const publicPrepaid = require('../publicPrepaid');
const publicPromo = require('../publicPromo');
const prepaidSources = sdk.coreModule('prepaidSources');
const promoCodes = sdk.coreModule('promoCodes');

// specs/site/public-request-abuse-and-grouping.md rule 7 — new quotes per e-mail address per 24 h.
const NEW_DEVIS_PER_EMAIL_PER_DAY = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const normalisedEmail = (email) => String(email || '').trim().toLowerCase();
// `createdAt` of a devis row is SQLite's `YYYY-MM-DD HH:MM:SS`, in UTC.
const sqliteUtc = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

// Rule 22 — what a request may write: a message of at most 2 000 characters, and at most 10 of them
// appended to one quote.
const MAX_MESSAGE_LENGTH = 2000;
const MAX_APPENDED_MESSAGES = 10;

/**
 * Rule 12 — the website quote of the same stay: same normalised e-mail, same property, same dates,
 * neither converted nor paid. Only a request from the site is ever found: a quote the operator typed is
 * theirs. `operatorTouched` (rule 21) is 1 once the operator did anything with it — a status other
 * than draft, an opening, an edit, a guest e-mail; `hasLinks` once a payment link of any status exists — except an unpaid one the quote e-mail minted (site-quote-email.md rule 14d).
 * Either makes the quote message-only, except a guest link for the holder of the token (rule 27).
 */
function findOpenSameStay(email, { propertyId, startDate, endDate }) {
  return db.prepare(`
    SELECT r.id, r.devisNumber, r.publicToken, r.createdAt, r.finalPrice,
           CASE WHEN COALESCE(r.devisStatus, 'draft') <> 'draft'
                  OR r.operatorSeenAt IS NOT NULL
                  OR EXISTS (SELECT 1 FROM read_reservation_history h WHERE h.reservationId = r.id
                              AND h.eventType NOT IN ('create', 'public_update', 'public_message', 'terms_accepted'))
                  OR EXISTS (SELECT 1 FROM read_email_log l WHERE l.reservationId = r.id
                              AND l.templateId NOT IN (SELECT id FROM read_email_templates WHERE stableKey = 'site_quote'))
                THEN 1 ELSE 0 END AS operatorTouched,
           CASE WHEN EXISTS (SELECT 1 FROM read_payment_links p WHERE p.reservationId = r.id
                              AND NOT (COALESCE(p.origin, '') = 'site-quote-mail' AND p.status <> 'paid')) THEN 1 ELSE 0 END AS hasLinks
      FROM read_reservations r
      JOIN read_clients c ON c.id = r.clientId
     WHERE r.kind = 'devis' AND r.requestOrigin = 'public'
       AND lower(trim(c.email)) = ?
       AND r.propertyId = ? AND r.startDate = ? AND r.endDate = ?
       AND COALESCE(r.devisStatus, 'draft') IN ('draft', 'sent', 'accepted')
       AND r.convertedReservationId IS NULL
       AND NOT EXISTS (SELECT 1 FROM read_payment_links p WHERE p.reservationId = r.id AND p.status = 'paid')
     ORDER BY r.id DESC
     LIMIT 1
  `).get(normalisedEmail(email), Number(propertyId), startDate, endDate) || null;
}

/** Rule 7 — new website quotes for this e-mail in the last 24 h (an update is not one). */
function newDevisLastDay(email, now = Date.now()) {
  return Number((db.prepare(`
    SELECT COUNT(*) AS n FROM read_reservations r JOIN read_clients c ON c.id = r.clientId
     WHERE r.kind = 'devis' AND r.requestOrigin = 'public' AND lower(trim(c.email)) = ? AND r.createdAt >= ?
  `).get(normalisedEmail(email), sqliteUtc(now - DAY_MS)) || {}).n || 0);
}

/**
 * What a request asks for, beyond who and when: two requests with the same fingerprint are the same
 * request (a double click, edge case of rule 13), and the second changes nothing.
 */
function requestFingerprint(value, message, prepaid = null, promoCode = null) {
  const lines = (list, key) => (list || []).map((l) => [Number(l[key]), Number(l.quantity || 1)]).sort((a, b) => a[0] - b[0]);
  return require('crypto').createHash('sha256').update(JSON.stringify({
    adults: value.adults, teens: value.teens, children: value.children, babies: value.babies, babyBeds: value.babyBeds,
    checkInTime: value.checkInTime || null, checkOutTime: value.checkOutTime || null,
    options: lines(value.options, 'optionId'), resources: lines(value.resources, 'resourceId'),
    message: String(message || '').trim(),
    prepaid: prepaid ? `${prepaid.kind}:${String(prepaid.code || '').replace(/[\s-]/g, '').toUpperCase()}` : null,
    ...(promoCode ? { promo: String(promoCode).trim().toUpperCase() } : {}),
  })).digest('hex');
}

/** The dated line a request appends to the notes (rules 13 and 21). */
function updateNote(message, identityNote, todayIso, { messageOnly = false } = {}) {
  const [y, m, d] = String(todayIso).split('-');
  const head = `${messageOnly ? 'Message ajouté' : 'Demande mise à jour'} depuis le site le ${d}/${m}/${y}`;
  const text = String(message || '').trim();
  return [text ? `${head} :\n${text}` : `${head}.`, identityNote].filter(Boolean).join('\n\n');
}

/**
 * Per-person card options asked for beyond `persons × servings` (specs/site/site-meal-portions.md rule 3).
 * Returns the refusal, written in the visitor's language, + the usual `details` shape, or null when
 * everything fits.
 */
function checkPortionCaps(input, engineQuote, lang = 'fr') {
  const asked = new Map((input.options || []).map((o) => [Number(o.optionId), Number(o.quantity || 0)]));
  if (!asked.size) return null;
  const options = optionsModel.listForProperty(Number(input.propertyId)).filter(isPerPersonCardOption);
  for (const option of options) {
    const quantity = asked.get(Number(option.id));
    if (!(quantity > 0)) continue;
    const limit = portionCap({
      option,
      persons: Number(engineQuote.persons || 0),
      nights: Number(engineQuote.nights || 0),
      checkInTime: input.checkInTime,
      checkOutTime: input.checkOutTime,
      property: { defaultCheckIn: engineQuote.defaultCheckIn, defaultCheckOut: engineQuote.defaultCheckOut },
    });
    if (quantity > limit.cap) {
      return {
        message: portionWording(option, lang).refusal({ ...limit, nights: Number(engineQuote.nights || 0) }),
        details: [{ field: 'options', issue: `option ${option.id} quantity ${quantity} exceeds ${limit.cap}` }],
      };
    }
  }
  return null;
}

const sameText = (a, b) => String(a || '').trim().toLocaleLowerCase('fr') === String(b || '').trim().toLocaleLowerCase('fr');
const sameDigits = (a, b) => String(a || '').replace(/\D/g, '') === String(b || '').replace(/\D/g, '');

/**
 * The note filed on the devis when the e-mail matched an existing client but the visitor typed
 * another identity (specs/site/public-api.md rule 13). Empty when everything typed matches the record.
 * `statedLang` is null when the request stated no language: silence is not a different language.
 */
function submittedIdentityNote(client, guest, statedLang) {
  const langDiffers = statedLang && String(client.emailLanguage || 'fr') !== statedLang;
  if (sameText(client.firstName, guest.firstName) && sameText(client.lastName, guest.lastName)
    && sameDigits(client.phone, guest.phone) && !langDiffers) return '';
  const typed = [`${guest.firstName} ${guest.lastName}`.trim(), guest.phone, statedLang ? `langue ${statedLang}` : '']
    .filter(Boolean).join(', ');
  return `Client existant reconnu par l'e-mail — identité saisie : ${typed}. La fiche client n'a pas été modifiée.`;
}

// A filled `_hp` of any shape is a bot: only a person's untouched field (absent, empty, spaces) goes on.
function honeypotFilled(value) {
  return typeof value === 'string' ? value.trim() !== '' : Boolean(value);
}

function create(req, res) {
  // Without a JSON content type the parser leaves no body at all (Express 5).
  const body = req.body ?? {};
  // Honeypot: a filled `_hp` means a bot. Respond like a success WITHOUT persisting anything, so a
  // spammer can't tell a block from a pass (specs/site/public-api.md §3 edge cases).
  if (honeypotFilled(body._hp)) {
    return ok(res, { status: 'pending' }, 201);
  }

  const v = validateStayInput(body, {
    todayIso: sdk.coreModule('reservationHelpers').getTodayIsoDate(),
    horizonUntil: sdk.coreModule('bookingHorizon').lodgingHorizonUntil(),
  });
  if (!v.ok) return failT(res, req, 422, 'VALIDATION_FAILED', 'requestInvalid', withHorizonMessages(v.errors, langOf(req)));

  const g = validateGuest(body.guest);
  // Each refused field carries its own sentence, so the site can print it under that field
  // (specs/site/wordpress-plugin.md rule 28). `details` only gains keys: older plugins read `message`.
  if (!g.ok) {
    return failT(res, req, 422, 'VALIDATION_FAILED', 'clientInvalid', withFieldMessages(g.errors, labels(langOf(req)).fieldErrors));
  }

  const terms = checkTermsAcceptance(body.termsVersion);
  if (terms.error) return failT(res, req, terms.status, terms.code, terms.messageKey, terms.details);

  clampBabyBeds(v.value);

  const optErrors = checkOptionApplicability(v.value.propertyId, v.value.options);
  if (optErrors) return failT(res, req, 422, 'VALIDATION_FAILED', 'optionUnavailable', optErrors);

  const resErrors = checkResourceApplicability(v.value.propertyId, v.value.resources);
  if (resErrors) return failT(res, req, 422, 'VALIDATION_FAILED', 'resourceUnavailable', resErrors);

  // SDK 2.33.0 (specs/gift-vouchers/gift-vouchers.md rule 36) — an amount already paid elsewhere, named by an opaque field this plugin never reads.
  const prepaidInput = publicPrepaid.read(body);
  if (prepaidInput && prepaidInput.error) {
    return failT(res, req, 400, 'PREPAID_UNAVAILABLE', 'prepaidUnavailable', [{ field: 'prepaid', issue: 'unavailable' }]);
  }

  const property = db.prepare('SELECT maxGuests, maxBabies, basePriceIncludedGuests FROM read_properties WHERE id = ?').get(v.value.propertyId);
  if (!property) return failT(res, req, 404, 'PROPERTY_NOT_FOUND', 'propertyNotFound');

  // Same rule as the back-office (utils/capacity.js), but with NO force override on the public path
  // and no « unconfigured = uncapped » tolerance (specs/site/site-extra-guest-line.md rule 6).
  if (checkGuestCapacity({ ...property, maxGuests: publicGuestCap(property) }, v.value)) {
    return failT(res, req, 409, 'OVER_CAPACITY', 'overCapacity');
  }

  // Server-side availability re-check (the proxy's quote may be stale).
  const blocked = computeBlockedDates(v.value.propertyId, v.value.startDate, v.value.endDate);
  if (rangeHasBlockedNight(v.value.startDate, v.value.endDate, blocked)) {
    return failT(res, req, 409, 'DATES_UNAVAILABLE', 'datesUnavailable');
  }
  // Rule 24 — the visitor's own times against the neighbouring stays, as the back office judges them.
  if (stayTimesRefused(v.value)) return failT(res, req, 409, 'STAY_TIMES_UNAVAILABLE', 'stayTimesUnavailable');

  // Run the engine to enforce the stay rules and to surface the price for the receipt.
  const engineQuote = buildEngineQuote(v.value);
  if (engineQuote.error) {
    if (engineQuote.status === 404) return failT(res, req, 404, 'PROPERTY_NOT_FOUND', 'propertyNotFound');
    // The engine writes for the back-office, in French. The visitor reads our sentence; the
    // engine's own wording travels in `details`, where a diagnostic belongs.
    return failT(res, req, 422, 'VALIDATION_FAILED', 'quoteRefused', [{ field: 'quote', issue: engineQuote.error }]);
  }
  // Minimum stay, maximum stay, changeover days — every rule the back-office enforces, none of them
  // forceable from the site (specs/pricing/tariff-recipes.md §3.4 rule 23).
  // A night no season prices is not for sale (specs/site/booking-drawer-friction.md rule 10), whatever the
  // engine's fallback rate would make of it (`unpricedNights`, fixed at the 2026-10-27 audit).
  if (hasUnpricedNights(engineQuote)) return failT(res, req, 409, 'DATES_UNAVAILABLE', 'datesUnavailable');
  const breach = stayRuleBreach(engineQuote);
  if (breach) return failT(res, req, 409, breach.code, breach.key, undefined, ...breach.args);

  // Portions over what the stay can serve are REFUSED here, where the live quote only clamps
  // (specs/site/site-meal-portions.md rule 3): this request becomes the devis the guest pays, so it is
  // never quietly altered.
  const portionError = checkPortionCaps(v.value, engineQuote, langOf(req));
  if (portionError) {
    return fail(res, 422, 'VALIDATION_FAILED', portionError.message, portionError.details);
  }

  const visitor = req.visitor || {};
  // The code is judged once here, outside the transaction below: a refusal raised inside it would roll back the try the source
  // just counted, and a guessed code would never run out of tries. Nothing is held by this call.
  if (prepaidInput) {
    const judged = prepaidSources.apply(null, prepaidInput, { capCents: 0, visitor, dryRun: true });
    if (!judged.ok) return refusePrepaid(res, req, judged);
  }
  if (body.message !== undefined && body.message !== null && typeof body.message !== 'string') {
    return failT(res, req, 422, 'VALIDATION_FAILED', 'requestInvalid', [{ field: 'message', issue: 'must be a string' }]);
  }
  const message = cleanFreeText(body.message).trim();
  if (message.length > MAX_MESSAGE_LENGTH) {
    // The drawer prints the sentence as it is (its textarea also stops at 2 000).
    return failT(res, req, 422, 'VALIDATION_FAILED', 'messageTooLong',
      [{ field: 'message', issue: `at most ${MAX_MESSAGE_LENGTH} characters` }]);
  }
  // specs/site/promo-codes.md rules 5-8 — the typed code judged on this stay, now (the authoritative judgement of the request, outside the transaction below: a refusal raised
  // inside it would roll back the try the visitor's counter just took). The use itself is held inside it. A refused code refuses the request on the code only, nothing is created.
  const promoCode = publicPromo.read(body);
  const lang = langOf(req);
  // Rule 9 — the holder of the open quote (its token) is not refused their own use of a code at its cap.
  const sameStay = findOpenSameStay(g.value.email, v.value);
  const ownRef = sameStay && sameStay.publicToken && tokensMatch(sameStay.publicToken, body.publicToken) ? `lodging:${sameStay.id}` : undefined;
  const promoJudged = publicPromo.judge({
    code: promoCode, engineInput: v.value, buildEngineQuote, visitor, lang, ref: ownRef,
  });
  if (promoCode && !promoJudged.stayDiscount) return refusePromo(res, promoJudged.answer || promoCodes.unavailable(lang));
  const fingerprint = requestFingerprint(v.value, message, prepaidInput, promoCode);

  // Rules 12-16 — the same stay as an open website quote updates that quote instead of creating one.
  if (sameStay) {
    return updateSameStay(req, res, {
      sameStay, value: v.value, guest: g.value, message, fingerprint, terms, visitor, prepaidInput, promoCode, promoJudged,
    });
  }
  // Rule 7 — a per-address cap on NEW quotes; never shared with any other visitor (rule 8).
  if (newDevisLastDay(g.value.email) >= NEW_DEVIS_PER_EMAIL_PER_DAY) {
    return failT(res, req, 429, 'TOO_MANY_REQUESTS', 'requestsPendingForEmail');
  }

  // The language the guest was actually reading when they asked (specs/site/site-english-version.md
  // rules 11-13). Two columns need it, not one: a guest email resolves from the CLIENT and the
  // quote PDF from the DEVIS, so setting one alone ships an English email with a French PDF.
  const langWasStated = langStated(req);
  // Where the visitor came from (specs/site/site-traffic-analytics.md rules 15-17). Never a reason to
  // refuse: an invalid record is already reduced to `null` by its validator.
  const attribution = validateAttribution(body.attribution);
  const origin = classifyAttribution(attribution);

  const persist = db.transaction(() => {
    // Resolve-or-create the client by normalized email. An anonymous request never changes a stored
    // client field — name, phone or language (fixed at the 2026-10-27 audit: anyone knowing a guest's
    // address could rewrite their email language). What the visitor typed, when it differs, is kept on
    // the devis notes for the operator to read and apply by hand.
    let client = clientsModel.findByEmail(g.value.email);
    let identityNote = '';
    let createdClientId = null;
    if (!client) {
      client = clientsModel.insert({
        firstName: g.value.firstName, lastName: g.value.lastName,
        email: g.value.email, phone: g.value.phone,
        emailLanguage: lang,
      }, { source: { type: 'label', label: 'Demande de réservation sur le site' } });
      createdClientId = client.id;
    } else {
      identityNote = submittedIdentityNote(client, g.value, langWasStated ? lang : null);
    }

    const result = devisModel.create({
      propertyId: v.value.propertyId,
      clientId: client.id,
      startDate: v.value.startDate,
      endDate: v.value.endDate,
      checkInTime: v.value.checkInTime,
      checkOutTime: v.value.checkOutTime,
      adults: v.value.adults,
      children: v.value.children,
      teens: v.value.teens,
      babies: v.value.babies,
      // Baby beds are couchage, not a resource line — persisting them on the devis `babyBeds` field
      // makes them visible in the operator's Couchage section (the "Lit bébé" resource is filtered
      // out of the supplements list). specs/site/site-booking-notifications.md §3 rule 16.
      babyBeds: v.value.babyBeds,
      selectedOptions: siteLines(v.value.propertyId, v.value.options),
      selectedResources: (v.value.resources || []).map((r) => ({ resourceId: r.resourceId, quantity: r.quantity })),
      platform: 'direct',
      // Public/site devis: planning-card options are billed by quantity + left unscheduled for the
      // operator to arrange (specs/site/public-planning-options.md); a per-person one counts portions,
      // already checked against the stay's cap above (specs/site/site-meal-portions.md).
      planningCardAsQuantity: true,
      notes: [message, identityNote].filter(Boolean).join('\n\n'),
      // The quote PDF reads this column and no other (utils/devisPdf.js), and it becomes the
      // reservation's language at conversion (devisModel.convertToReservation).
      pdfLanguage: lang,
      ...stayDiscountFieldsOf(promoJudged),
    });
    // Throwing rolls the client creation back with it; the error is answered below.
    if (result.error) throw Object.assign(new Error(result.error), { devisError: result });

    const devis = result.data;
    // Mark the row as a public-origin request so the admin can filter/badge it, and mint the per-devis
    // capability token that authorises the public /pay + /status routes (specs/site/public-online-payment.md
    // §7).
    const publicToken = generateToken();
    sdk.core.reservations.setPublicOrigin(db, devis.id, publicToken);
    if (attribution) {
      sdk.core.reservations.setAttribution(db, devis.id, {
        channel: origin.channel, label: origin.label, attribution: JSON.stringify(attribution), at: new Date().toISOString(),
      });
    }

    if (terms.version) {
      termsModel.insertAcceptance({
        reservationId: devis.id,
        termsVersionId: terms.version.id,
        version: terms.version.version,
        acceptedAt: new Date().toISOString(),
        ip: visitor.ip,
        userAgent: visitor.userAgent,
        pluginVersion: visitor.pluginVersion,
      });
    }
    requestStore.recordStay(devis.id, fingerprint, { createdClientId });
    const prepaid = prepaidInput ? holdPrepaid(devis.id, prepaidInput, visitor) : null;
    const promo = promoJudged.stayDiscount ? holdPromo({
      devis, client, code: promoCode, judged: promoJudged, propertyId: v.value.propertyId, visitor, lang,
    }) : null;
    return { devis, publicToken, prepaid, promo };
  });

  let persisted;
  try {
    // A hold and the quote are one transaction: two requests for the same code cannot both take its last cents.
    persisted = prepaidInput || promoJudged.stayDiscount ? persist.immediate() : persist();
  } catch (e) {
    if (e.prepaidRefusal) return refusePrepaid(res, req, e.prepaidRefusal);
    if (e.promoRefusal) return refusePromo(res, e.promoRefusal);
    if (e.devisError) {
      // Same reasoning as the engine above: the model's French wording is a diagnostic.
      return failT(res, req, e.devisError.status || 400, 'BOOKING_REQUEST_FAILED', 'quoteRefused',
        [{ field: 'devis', issue: String(e.devisError.error || '') }]);
    }
    throw e;
  }
  const { devis, publicToken, prepaid, promo } = persisted;
  if (visitor.pluginVersion) settings.recordPluginVersion(visitor.pluginVersion);

  // Best-effort admin notification (specs/site/site-booking-notifications.md §3 rule 6). Fire-and-forget:
  // the service swallows its own errors, so a failed/disabled/unconfigured email never affects the
  // visitor's 201 response.
  Promise.resolve(notificationService.notifyNewSiteDevis(devis.id)).catch(() => {});
  // specs/emails/site-quote-email.md rules 2-3 — the visitor's quote leaves 15 minutes from now, whatever happens meanwhile.
  quoteMail.arm(devis.id);

  return ok(res, {
    requestId: devis.id,
    // Capability token the proxy must echo back on /pay + /status for this devis (never guessable).
    publicToken,
    status: 'pending',
    reference: devis.devisNumber || null,
    propertyId: v.value.propertyId,
    startDate: v.value.startDate,
    endDate: v.value.endDate,
    finalPrice: Number(devis.finalPrice || 0),
    currency: 'EUR',
    updated: false,
    requestedOn: String(devis.createdAt || '').slice(0, 10) || null,
    ...(prepaid ? { prepaid } : {}),
    ...(promo ? { promo } : {}),
  }, 201);
}

/** The stay discount columns a judged code fills on the devis (rule 12): the code's label, a percentage as typed, an amount already capped at the base; none for a stay with no code. */
function stayDiscountFieldsOf(judged) {
  if (!judged.stayDiscount) return {};
  return { stayDiscountMode: judged.stayDiscount.mode, stayDiscountValue: judged.stayDiscount.value, stayDiscountLabel: judged.stayDiscount.label };
}

/**
 * Rule 9 — the code's use, held inside the request's transaction, re-judged there (two visitors cannot both take the last use, a window that closed since the quote refuses the
 * request). A refusal rolls the whole request back. → the block the page shows.
 */
function holdPromo({
  devis, client, code, judged, propertyId, visitor, lang,
}) {
  const answer = promoCodes.hold({
    kind: publicPromo.KIND,
    itemIds: [propertyId],
    code,
    baseCents: judged.baseCents,
    ref: `lodging:${devis.id}`,
    subject: {
      label: `Devis ${devis.devisNumber || devis.id}`,
      clientName: `${client.firstName || ''} ${client.lastName || ''}`.trim(),
      path: `/reservations/new?mode=devis&devisId=${devis.id}`,
    },
    visitor,
    lang,
  });
  if (!answer.ok) throw Object.assign(new Error(answer.code || 'PROMO_UNAVAILABLE'), { promoRefusal: answer.none ? promoCodes.unavailable(lang) : answer });
  return promoCodes.projectionOf({ ...answer, discountCents: Math.round(Number(devis.stayDiscountAmount || 0) * 100) || answer.discountCents });
}

function refusePromo(res, answer) {
  return fail(res, answer.status || 422, answer.code, answer.message, [{ field: 'promoCode', issue: answer.code, message: answer.message }]);
}

/**
 * Holds what the request's `prepaid` field is worth on the quote just created (inside its transaction), never above what the
 * stay asks before arrival. A refusal rolls the quote back. → the block the page shows.
 */
function holdPrepaid(devisId, input, visitor) {
  const stored = db.prepare('SELECT propertyId, depositAmount, balanceAmount FROM read_reservations WHERE id = ?').get(Number(devisId));
  const depositCents = Math.round(Number(stored.depositAmount || 0) * 100);
  const balanceCents = Math.round(Number(stored.balanceAmount || 0) * 100);
  const answer = prepaidSources.apply(devisId, input, { capCents: depositCents + balanceCents, visitor });
  if (!answer.ok) throw Object.assign(new Error(answer.code), { prepaidRefusal: answer });
  const mode = sdk.coreModule('publicPaymentMode').resolvePublicPaymentMode(db, stored.propertyId, depositCents);
  return publicPrepaid.projection(answer, publicPrepaid.amounts({
    mode, depositCents, balanceCents, heldCents: answer.heldCents,
  }));
}

function refusePrepaid(res, req, answer) {
  if (answer.retryAfterSeconds) res.set('Retry-After', String(answer.retryAfterSeconds));
  return fail(res, answer.status, answer.code, answer.message, publicPrepaid.refusalDetails(answer));
}

/**
 * Rules 13-16 and 20-22 — a request for the stay of an existing website quote.
 *
 * - An untouched draft takes the new request: party, times, options and resources, priced by the
 *   engine as a creation; the message appended; number, token and earlier CGV acceptances kept, the new
 *   acceptance recorded.
 * - A quote the operator touched (rule 21) is never changed: the message is appended, the operator told.
 * - The same request twice (a double click) changes nothing.
 * - The quote's id, number, price and payment token are answered only to a request that carries its
 *   current token (rule 20): knowing a guest's e-mail and dates must never hand anyone their quote.
 */
function updateSameStay(req, res, {
  sameStay, value, guest, message, fingerprint, terms, visitor, prepaidInput, promoCode, promoJudged,
}) {
  const holdsToken = Boolean(sameStay.publicToken) && tokensMatch(sameStay.publicToken, req.body.publicToken);
  const respond = ({
    updated, messageAdded = false, messageOnly = false, finalPrice = sameStay.finalPrice, prepaid = null, promo = null,
  }) => ok(res, {
    status: 'pending',
    propertyId: value.propertyId,
    startDate: value.startDate,
    endDate: value.endDate,
    updated,
    // Present on every answer for a quote the operator touched (rules 21, 30): true once the message
    // was appended, false past the cap.
    ...(messageOnly ? { messageAdded } : {}),
    // The date the guest first asked, for « Votre demande du <date> a été mise à jour. »
    requestedOn: String(sameStay.createdAt || '').slice(0, 10) || null,
    ...(holdsToken ? {
      requestId: sameStay.id,
      publicToken: sameStay.publicToken,
      reference: sameStay.devisNumber || null,
      finalPrice: Number(finalPrice || 0),
      currency: 'EUR',
      ...(prepaid ? { prepaid } : {}),
      ...(promo ? { promo } : {}),
    } : {}),
  }, 201);

  const stay = requestStore.getStay(sameStay.id);
  if (stay && stay.fingerprint === fingerprint) return respond({ updated: false });

  const client = clientsModel.findByEmail(guest.email);
  const identityNote = client ? submittedIdentityNote(client, guest, langStated(req) ? langOf(req) : null) : '';
  const todayIso = sdk.coreModule('reservationHelpers').getTodayIsoDate();
  // Rule 27 — a payment link on a quote the operator never touched was made by the guest's own
  // drawer (an operator link needs the fiche): for the holder of the token, the quote is still theirs
  // to change; the next payment retires that link at the provider and mints one at the new price.
  const messageOnly = Number(sameStay.operatorTouched) === 1 || (Number(sameStay.hasLinks) === 1 && !holdsToken);
  const appendsLeft = (stay ? Number(stay.appendCount || 0) : 0) < MAX_APPENDED_MESSAGES;
  const note = updateNote(message, identityNote, todayIso, { messageOnly });
  const messageDropped = !appendsLeft;

  const persist = db.transaction(() => {
    let result;
    if (messageOnly) {
      result = devisModel.appendPublicMessage(sameStay.id, appendsLeft ? note : '');
    } else {
      result = devisModel.updateFromPublicRequest(sameStay.id, {
        adults: value.adults,
        children: value.children,
        teens: value.teens,
        babies: value.babies,
        babyBeds: value.babyBeds,
        checkInTime: value.checkInTime,
        checkOutTime: value.checkOutTime,
        selectedOptions: siteLines(value.propertyId, value.options),
        selectedResources: (value.resources || []).map((r) => ({ resourceId: r.resourceId, quantity: r.quantity })),
        planningCardAsQuantity: true,
        // The untouched quote carries no discount of the operator's: it is the code's, replaced by the one typed now (or cleared).
        ...(promoJudged.stayDiscount ? stayDiscountFieldsOf(promoJudged) : { stayDiscountMode: null, stayDiscountValue: null, stayDiscountLabel: null }),
      }, { note: appendsLeft ? note : '' });
    }
    if (result.error) throw Object.assign(new Error(result.error), { devisError: result });
    if (terms.version && !messageOnly) {
      termsModel.insertAcceptance({
        reservationId: sameStay.id,
        termsVersionId: terms.version.id,
        version: terms.version.version,
        acceptedAt: new Date().toISOString(),
        ip: visitor.ip,
        userAgent: visitor.userAgent,
        pluginVersion: visitor.pluginVersion,
      });
    }
    requestStore.recordStay(sameStay.id, fingerprint, { appended: appendsLeft });
    // A quote the visitor changed asks for what it now is: the voucher held for the old one goes back, the typed one is held again.
    if (!messageOnly) {
      prepaidSources.releaseFor(sameStay.id, 'replaced');
      if (prepaidInput) prepaid = holdPrepaid(sameStay.id, prepaidInput, visitor);
      promoCodes.release(`lodging:${sameStay.id}`, 'replaced');
      if (promoJudged.stayDiscount) {
        promo = holdPromo({
          devis: result.data, client, code: promoCode, judged: promoJudged, propertyId: value.propertyId, visitor, lang: langOf(req),
        });
      }
    }
    return result.data;
  });

  let devis;
  let prepaid = null;
  let promo = null;
  try {
    devis = (prepaidInput || promoCode || promoJudged.stayDiscount) && !messageOnly ? persist.immediate() : persist();
  } catch (e) {
    if (e.prepaidRefusal) return refusePrepaid(res, req, e.prepaidRefusal);
    if (e.promoRefusal) return refusePromo(res, e.promoRefusal);
    if (e.devisError) {
      return failT(res, req, e.devisError.status || 400, 'BOOKING_REQUEST_FAILED', 'quoteRefused',
        [{ field: 'devis', issue: String(e.devisError.error || '') }]);
    }
    throw e;
  }
  if (visitor.pluginVersion) settings.recordPluginVersion(visitor.pluginVersion);
  Promise.resolve(notificationService.notifyNewSiteDevis(sameStay.id, messageDropped ? { updated: true, messageDropped: true } : { updated: true }))
    .catch(() => {});
  // Rules 3, 23 — a change of the request before the mail left starts its window again; it never sends a second mail, and a
  // message appended to a touched quote changes no devis. The link the mail minted for the old price is retired by the devis
  // model's own re-pricing (devisModel.retireStaleLinks, site-quote-email rule 14d).
  if (!messageOnly) {
    quoteMail.postpone(sameStay.id);
    // Site-quote-email rule 14d — a voucher held by this request moves no devis amount, so the model's re-pricing did not
    // see the mail link at the un-reduced price: judged here by what « Payer » would now charge.
    sdk.coreModule('siteQuoteMail').retireMismatchedLinks(sameStay.id).catch(() => {});
  }
  // Rule 30 — past the cap of rule 22 a touched quote gained nothing: neither « mise à jour » nor
  // « message ajouté » would be true. `messageAdded: false` still marks the answer message-only, so the
  // drawer never pays it (rule 27).
  if (messageOnly) return respond({ updated: !messageDropped, messageAdded: !messageDropped, messageOnly: true });
  return respond({
    updated: true, finalPrice: devis && devis.finalPrice, prepaid, promo,
  });
}

/**
 * Rules 13, 15-17. `version` is the current published version when the guest accepted it, null when
 * the emergency switch is off and nothing (valid) was sent. A refusal names its sentence by
 * `messageKey` (publicLabels), answered in the visitor's language like every other public error.
 */
function sentTermsVersion(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') return Number.isInteger(value) ? value : NaN;
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
}

function checkTermsAcceptance(termsVersion) {
  const { requireTermsAcceptance } = settings.termsSettings();
  const current = termsModel.getCurrent();
  const sent = sentTermsVersion(termsVersion);
  if (requireTermsAcceptance) {
    if (!current) {
      return { error: true, status: 503, code: 'TERMS_NOT_CONFIGURED', messageKey: 'termsUnavailableForBooking' };
    }
    if (sent === null) {
      return { error: true, status: 422, code: 'TERMS_NOT_ACCEPTED', messageKey: 'termsNotAccepted' };
    }
  }
  if (sent === null || !current) return { version: null };
  if (sent !== current.version) {
    return {
      error: true,
      status: 409,
      code: 'TERMS_OUTDATED',
      messageKey: 'termsOutdated',
      details: [{ field: 'termsVersion', issue: 'outdated', currentVersion: current.version }],
    };
  }
  return { version: current };
}

module.exports = { create, checkTermsAcceptance, submittedIdentityNote, requestFingerprint, NEW_DEVIS_PER_EMAIL_PER_DAY, MAX_MESSAGE_LENGTH, MAX_APPENDED_MESSAGES };
