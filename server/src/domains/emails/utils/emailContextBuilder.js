/**
 * Email template context builder — pure (specs/emails/email-automation.md §3 rule 3 + §4.4).
 *
 * Given the enriched reservation graph (reservation row + client + property + options +
 * app settings), produces a flat `{ vars, flags }` object the renderer consumes. Every
 * value is normalised to a string. Missing source columns default to the empty string so
 * the renderer never emits `undefined`.
 *
 * Pure: no DB access of its own (the schedule of a composed stay is the one thing asked of its plugin). The caller passes raw rows; this module just shapes them.
 */

const { ADDED_GUESTS_TAX_LABEL } = require('../../../shared/platformPaidGuests');
const { bankAccountHolderOf } = require('../../settings/utils/settingsDerived');
const propertyArticle = require('../../catalogue/utils/propertyArticle');
const { pendingFactsOf } = require('../../catalogue/utils/propertyFacts');
const { formatDateLong, formatTimeShort } = require('../../../shared/dateFr');
const { renderText } = require('../../reservations/utils/stayTextCatalogue');
const { emailAmount } = require('../../../shared/emailMoney');
const { isClientVisibleOption, isListedInEmail } = require('../../catalogue/utils/optionVisibility');
const { isCleaningOption } = require('../../pricing/utils/cleaningOption');
const { isChoreFreeChannel } = require('../../catalogue/utils/platformNameFormat');
const { resolveCancelOn } = require('../../pricing/utils/paymentSchedule');
const { buildStayContent } = require('./stayContentContext');
const { datesNotHeldSentence } = require('./datesNotHeldSentence');
const { displayOfStay, cautionOfStay } = require('../../catalogue/utils/stayComposers');
const { resolveEmailIdentity } = require('../../../shared/emailIdentity');
const { isPlaceholderClient } = require('../../clients/utils/placeholderClient');
const { roundMoneyOrZero, roundMoneyOrZero: round2c } = require('../../../shared/money');
const { modeOf: publicPaymentModeOf } = require('../../payments/utils/publicPaymentMode');
const { buildPaymentOffer, resolveQuoteInstallments } = require('../../pricing/utils/quoteInstallmentOffer');
const { installmentSuffix, buildReference } = require('../../pricing/utils/transferReference');
const reservationHelpers = require('../../pricing/utils/reservationHelpers');
const { saleChannel } = require('../../catalogue/utils/saleChannel');
const { isPlatformCollectingTouristTax } = require('../../pricing/utils/pricing');

function safeStr(v) {
  return v == null ? '' : String(v);
}

function diffDays(startIso, endIso) {
  if (!startIso || !endIso) return 0;
  const s = new Date(`${startIso}T00:00:00Z`);
  const e = new Date(`${endIso}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 0;
  return Math.max(0, Math.round((e - s) / 86400000));
}

function joinAddress(client) {
  if (!client) return '';
  const parts = [
    [safeStr(client.streetNumber).trim(), safeStr(client.street).trim()].filter(Boolean).join(' ').trim(),
    [safeStr(client.postalCode).trim(),   safeStr(client.city).trim()].filter(Boolean).join(' ').trim(),
  ].filter(Boolean);
  return parts.join(', ');
}

// Bed configuration string used inside the J-7 reminder body. Omits zero counts so we
// don't print "0 lit bébé". Examples:
//   { single: 1, double: 2, baby: 0 } → "2 lits doubles, 1 lit simple"
//   { single: 0, double: 0, baby: 1 } → "1 lit bébé"
//   { single: 0, double: 0, baby: 0 } → ""
function formatBedConfig({ singleBeds, doubleBeds, babyBeds }, lang = 'fr') {
  const parts = [];
  const dn = Number(doubleBeds || 0);
  const sn = Number(singleBeds || 0);
  const bn = Number(babyBeds || 0);
  if (lang === 'en') {
    if (dn > 0) parts.push(`${dn} double bed${dn > 1 ? 's' : ''}`);
    if (sn > 0) parts.push(`${sn} single bed${sn > 1 ? 's' : ''}`);
    if (bn > 0) parts.push(`${bn} baby cot${bn > 1 ? 's' : ''}`);
    return parts.join(', ');
  }
  if (dn > 0) parts.push(`${dn} lit${dn > 1 ? 's' : ''} double${dn > 1 ? 's' : ''}`);
  if (sn > 0) parts.push(`${sn} lit${sn > 1 ? 's' : ''} simple${sn > 1 ? 's' : ''}`);
  if (bn > 0) parts.push(`${bn} lit${bn > 1 ? 's' : ''} bébé`);
  return parts.join(', ');
}

// Combine the property's stored French article with its name for "votre séjour <…>" phrasing
// (specs/emails/email-automation.md §3 rule 13). The article is operator-chosen per property — the
// only reliable source, since gender/elision can't be inferred from arbitrary brand names.
//   'au'    + 'Gite'           → 'au Gite'
//   'à la'  + 'Tente'          → 'à la Tente'
//   "à l'"  + 'Aventura Lodge' → "à l'Aventura Lodge"   (elided forms glue, no space)
//   'aux'   + 'Gîtes'          → 'aux Gîtes'
function formatPropertyWithArticle(name, article, lang = 'fr') {
  // English has no gendered article to glue — the EN bodies phrase it as "at {{propertyWithArticle}}",
  // so the name alone reads cleanly. A French name starting with its own article contracts with it
  // (specs/emails/guest-email-texts-made-simple.md rule 30): « Le Fournil » → « au Fournil ».
  return propertyArticle.format(safeStr(name), article, lang);
}

// Minimal language normaliser shared with the send pipeline (kept inline to avoid a circular require).
function normaliseLang(v) {
  return String(v || '').toLowerCase() === 'en' ? 'en' : 'fr';
}

// `activity` names the terms the link opens; the lodging's are the page's default (specs/emails/session-confirmation-warm-and-calendar.md rule 5: a session's confirmation links the `resource` terms).
function buildCgvUrl(settings, termsVersion, activity = 'lodging') {
  const origin = String(settings.publicSiteOrigin || process.env.PUBLIC_SITE_ORIGIN || '').trim().replace(/\/+$/, '');
  if (!origin || !termsVersion) return '';
  return activity === 'lodging' ? `${origin}/cgv/?v=${termsVersion}` : `${origin}/cgv/?activity=${encodeURIComponent(activity)}&v=${termsVersion}`;
}

/**
 * @param {{
 *   reservation: object,           // reservations row
 *   client: object | null,         // clients row
 *   property: object | null,       // properties row
 *   options: object[],             // joined reservation_options rows (with options.title + autoOptionType)
 *   resources: object[],           // joined reservation_resources rows (with resources.name)
 *   settings: object,              // app_settings row
 *   cancellationKept?: number,     // the sum a cancellation keeps, from utils/cancellationKeptForEmail (rule 61)
 * }} input
 * @returns {{ vars: object, flags: object }}
 */
// The core may ask whether a plugin is live, never import it (specs/plugins/plugins-phase-0-foundation.md).
function hourlyResourcesLive() {
  try { return require('../../settings/ports/pluginHost').registry.isLive('hourly-resources'); } catch { return false; }
}

// « 2 adultes, 1 enfant » — the party of a quote, zero kinds left out (specs/emails/site-quote-email.md rule 13.3).
const PARTY_KINDS = Object.freeze({
  fr: [['adults', 'adulte', 'adultes'], ['teens', 'adolescent', 'adolescents'], ['children', 'enfant', 'enfants'], ['babies', 'bébé', 'bébés']],
  en: [['adults', 'adult', 'adults'], ['teens', 'teenager', 'teenagers'], ['children', 'child', 'children'], ['babies', 'baby', 'babies']],
});
function formatParty(reservation, lang) {
  return PARTY_KINDS[lang === 'en' ? 'en' : 'fr']
    .map(([key, one, many]) => [Number(reservation[key] || 0), one, many])
    .filter(([n]) => n > 0)
    .map(([n, one, many]) => `${n} ${n > 1 ? many : one}`)
    .join(', ');
}

// The number a payment reference carries (rule 14): a devis' own, a converted stay's devis number, else the reservation number.
function referenceNumberOfRow(row) {
  try {
    return require('../../reservations/utils/stayTransferReference').referenceNumberOfStay(require('../../../database'), row);
  } catch { return ''; }
}

function buildContext({ reservation, client, property, options = [], resources = [], customOptions = [], settings = {}, bedLinenProvidedByDefault = false, lang = 'fr', arrivalComplementDetail = null, stayFacts = null, sequence = null, termsVersion = null, pluginContext = null, installment = null, cancellationKept = 0, today = null }) {
  // The guest email sequence reads the RAW option lines (it applies the visibility filter itself).
  // specs/platforms/airbnb-no-checkout-chores.md rule 6 — a free « Frais de ménage » line is a cleaning
  // the guest paid for, exactly as the SAS reads it (isCleaningSoldForReservation).
  const customCleaningBooked = (customOptions || []).some((co) => isCleaningOption({ title: co.description }));
  // specs/reservations/domain-privatization.md rule 21 — a stay a plugin composed over several properties is named by its composer, in the
  // language of the mail, through the same article contraction as any property (« au domaine » / « the estate »), everywhere the mail names it.
  const composedDisplay = displayOfStay((reservation || {}).id);
  const named = composedDisplay
    ? { ...(property || {}), name: normaliseLang(lang) === 'en' && composedDisplay.stayNameEn ? composedDisplay.stayNameEn : composedDisplay.stayName, nameArticle: composedDisplay.nameArticle || 'au' }
    : property;
  // The owner's answer on the property wins; unanswered after the start assistant, nothing is said (specs/emails/guest-email-texts-made-simple.md rule 28).
  const linenPending = pendingFactsOf(named || {}).has('linen');
  const bedLinenProvided = !linenPending
    && (Number((named || {}).bedLinenProvided) === 1 || ((named || {}).bedLinenProvided == null && Boolean(bedLinenProvidedByDefault)));
  const pluginFlags = (pluginContext && pluginContext.flags) || {};
  const stayContent = buildStayContent({
    reservation, client, property: named, options, facts: { ...(stayFacts || {}), customCleaningBooked }, settings, lang, sequence: sequence || {},
    // specs/emails/guest-email-texts-made-simple.md rule 5 — the gate key already says how to get in.
    gateAccess: Boolean(pluginContext && pluginContext.flags && pluginContext.flags.hasGateAccess),
    // specs/guest-app/guest-app-arrival-time.md rule 27 — the app's own stay link, never the gate key's.
    stayAppUrl: pluginContext && pluginContext.flags && pluginContext.flags.hasStayApp ? pluginContext.tokens && pluginContext.tokens.stayAppUrl : '',
    // specs/guest-app/guest-app-come-to-estate.md rule 14 — that link opening on the « Venir au domaine » card, only while the plugin says so.
    stayAppRouteUrl: pluginContext && pluginContext.flags && pluginContext.flags.hasStayAppRoute ? pluginContext.tokens && pluginContext.tokens.stayAppRouteUrl : '',
    // specs/emails/pre-arrival-app-entries.md rules 1, 6 — what the guest enters in the stay app: the plugin's state of the stay, or for a platform message the property's plan and linen by default.
    bedPlan: {
      state: pluginFlags.hasBedPlanToFill ? 'toFill' : (pluginFlags.hasBedPlanDone ? 'done' : ''),
      deadline: pluginContext && pluginContext.tokens ? pluginContext.tokens.bedPlanDeadline : '',
      cotInApp: Boolean(pluginFlags.hasBabyBedInApp),
      generic: Boolean(pluginFlags.hasBedPlanGeneric) && bedLinenProvided,
    },
  });
  // Internal-only options (specs/linen/laundry-bath-mat.md §3 rule 11) never appear in client emails —
  // drop them up-front so every option-derived list/flag/complement line below ignores them.
  options = (options || []).filter(isClientVisibleOption);
  const r = reservation || {};
  const c = client || {};
  const p = named || {};
  // specs/emails/email-language-fr-en.md §3 rule 4 — every composed string below is emitted in `lang`.
  const L = normaliseLang(lang);
  const isEn = L === 'en';
  // An English email writes every amount the English way, « €963.39 », like the prices of its stay
  // texts (« €8 per person »), never « 963,39 € » beside them (specs/emails/email-language-fr-en.md rule 8).
  // specs/emails/email-language-fr-en.md rule 10 — one amount format across every template and stay text.
  const money = (n) => emailAmount(n, isEn ? 'en' : 'fr');
  // Localised catalog names (specs/emails/email-client-language-and-fiche-polish.md §3 rule 4): in English use
  // the option/resource English name, falling back to the French one when it's empty (never blanks an item).
  const optionName = (o) => {
    const fr = safeStr(o.title).trim();
    return isEn ? (safeStr(o.titleEn).trim() || fr) : fr;
  };
  const resourceName = (rr) => {
    const fr = safeStr(rr.name).trim();
    return isEn ? (safeStr(rr.nameEn).trim() || fr) : fr;
  };

  // Rule 19 — an iCal placeholder is no name: the greeting falls back to « Bonjour, » / « Hello, ».
  const placeholder = isPlaceholderClient(c);
  const firstName = placeholder ? '' : safeStr(c.firstName);
  const lastName = placeholder ? '' : safeStr(c.lastName);
  const fullName = `${firstName.trim()} ${lastName.trim()}`.trim();
  const checkInTime  = formatTimeShort(r.checkInTime  || p.defaultCheckIn  || '');
  const checkOutTime = formatTimeShort(r.checkOutTime || p.defaultCheckOut || '');

  const nights = diffDays(r.startDate, r.endDate);
  const totalGuests = Number(r.adults || 0) + Number(r.teens || 0) + Number(r.children || 0) + Number(r.babies || 0);

  // Options list — sorted alphabetically for stable rendering across boots.
  const optionsTitles = (options || [])
    .filter(isListedInEmail)
    .map(optionName)
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'fr'));
  // Rule 13 — an article sold twice is two lines of the stay and one title in the mail.
  const optionsList = [...new Set(optionsTitles)].join(', ');

  const hasOptions = optionsTitles.length > 0;
  const hasBedLinenOption = (options || []).some((o) => safeStr(o.autoOptionType) === 'bed_linen');
  // Cleaning ("Ménage") option — shared rule (tag OR name « ménage »), see utils/cleaningOption.js.
  // Name-matching fixes the bug where a hand-created « Ménage » option (no tag) left the "cleaning at
  // your charge" else-branch showing even when cleaning WAS booked; the SAS uses the same helper.
  // Also true on a channel that forbids checkout chores: the J-1 « il reste à votre charge » branch is a
  // chore request (specs/platforms/airbnb-no-checkout-chores.md rules 6, 8).
  const hasCleaningOption = (options || []).some(isCleaningOption) || customCleaningBooked
    || isChoreFreeChannel((reservation || {}).platform);

  // "Linge fourni par défaut" — the reservation's PROPERTY includes bed linen as a default-offered
  // option (specs/emails/j1-linen-default-message.md §3). When so, the J-1 reminder reassures the guest the
  // beds will be made on arrival, and the bed-linen option is dropped from the "Option(s) réservée(s)"
  // list (it isn't a chosen extra). `optionsList` itself is left intact for other templates (e.g. J-7).
  // The owner's answer on the property wins; unanswered after the start assistant, nothing is said
  // (specs/emails/guest-email-texts-made-simple.md rule 28, 2026-10-18).
  const reservedOptionsTitles = (options || [])
    .filter((o) => !(bedLinenProvided && safeStr(o.autoOptionType) === 'bed_linen'))
    .filter(isListedInEmail)
    .map(optionName)
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'fr'));
  const reservedOptionsList = [...new Set(reservedOptionsTitles)].join(', ');
  const hasReservedOptions = reservedOptionsTitles.length > 0;
  // "Bring your own linen" only when linen is neither provided by default nor on the reservation —
  // never contradicts the "beds made" line.
  const bedLinenBringYourOwn = !hasBedLinenOption && !bedLinenProvided && !linenPending;

  // Resources list (specs/emails/manual-email-from-template.md is unrelated; this is J-1 §3 rule 4) —
  // booked resources' names, sorted alphabetically for stable rendering.
  const resourcesTitles = (resources || [])
    .map(resourceName)
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'fr'));
  const resourcesList = [...new Set(resourcesTitles)].join(', ');
  const hasResources = resourcesTitles.length > 0;

  // A booked resource speaks through its own sentence (specs/plugins/plugins-phase-p-productisation.md rule
  // 11), `{{slots}}` recalling the slots placed on it while hourly resources are a live plugin
  // (specs/plugins/plugins-phase-3c-hourly-resources.md rule 15). `hasNordicBath`, `nordicBathSchedule` and
  // `nordicBathReminder` keep their names, so stored templates keep rendering.
  const parseSessions = (raw) => {
    if (Array.isArray(raw)) return raw;
    try { const parsed = JSON.parse(raw || '[]'); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
  };
  const hourlyLive = hourlyResourcesLive();
  const sessionsOf = (lines) => (hourlyLive ? lines : [])
    .filter((rr) => rr.priceType === 'per_hour')
    .flatMap((rr) => parseSessions(rr.sessions))
    .sort((a, b) => String(a && a.date).localeCompare(String(b && b.date)) || String(a && a.start).localeCompare(String(b && b.start)));
  const slotsLabel = (sessions) => sessions
    .filter((s) => s && s.date)
    .map((s) => {
      const day = formatDateLong(s.date, L);
      const start = s.start ? formatTimeShort(s.start) : '';
      const end = s.end ? formatTimeShort(s.end) : '';
      if (isEn) {
        if (start && end) return `on ${day} from ${start} to ${end}`;
        if (start) return `on ${day} at ${start}`;
        return `on ${day}`;
      }
      if (start && end) return `le ${day} de ${start} à ${end}`;
      if (start) return `le ${day} à ${start}`;
      return `le ${day}`;
    })
    .join(isEn ? ' and ' : ' et ');
  const sentenceOf = (rr) => safeStr(isEn ? (safeStr(rr.emailBookedTextEn).trim() || rr.emailBookedText) : rr.emailBookedText).trim();
  const speakingResources = (resources || []).filter((rr) => sentenceOf(rr));
  const hasNordicBath = speakingResources.length > 0;
  const nordicBathSchedule = hasNordicBath ? slotsLabel(sessionsOf(resources || [])) : '';
  const nordicBathReminder = speakingResources
    .map((rr) => renderText(sentenceOf(rr), { slots: slotsLabel(sessionsOf([rr])) }))
    .filter(Boolean)
    .join(' ');

  // Complement to collect on arrival (specs/emails/j2-email-coffee-and-sas-complement.md). The notice appears only
  // when an unpaid complement remains. The per-item breakdown matches the options/resources/custom
  // options flagged `inComplement` (paid ones, offered=0) + the tourist tax when it's in the
  // complement — so the guest knows what the complement corresponds to. The list may be partial vs.
  // the total (the complement can also carry an accommodation auto-gap), hence "comprend notamment".
  const complementAmountNum = Number(r.complementAmount || 0);
  const complementToCollect = complementAmountNum > 0 && Number(r.complementPaid || 0) !== 1;
  // specs/sas/defer-arrival-complement-to-checkout.md §3.3 rule 17 — the operator moved this collection to
  // the door (from the arrival SAS recap or from the fiche). Same lines, same total: only the moment
  // the guest is told about changes. Without this the J-2 and J-1 announce an arrival collection the
  // operator has already decided not to make.
  const complementAtCheckout = Number(r.complementDeferredToCheckout || 0) === 1;
  const inComplementItems = [];
  for (const o of (options || [])) {
    if (Number(o.inComplement || 0) === 1 && Number(o.offered || 0) !== 1) {
      inComplementItems.push({ label: safeStr(o.title).trim(), amount: Number(o.totalPrice || 0) });
    }
  }
  // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 23.
  const addedGuestsTaxLabel = isEn ? 'Additional tourist tax' : ADDED_GUESTS_TAX_LABEL;
  for (const rr of (resources || [])) {
    if (Number(rr.inComplement || 0) === 1 && Number(rr.offered || 0) !== 1) {
      inComplementItems.push({ label: safeStr(rr.name).trim(), amount: Number(rr.totalPrice || 0) });
    }
  }
  for (const co of (customOptions || [])) {
    if (Number(co.inComplement || 0) === 1 && Number(co.offered || 0) !== 1) {
      inComplementItems.push({ label: safeStr(co.description).trim(), amount: Number(co.amount || 0) });
    }
  }
  if (Number(r.touristTaxInComplement || 0) === 1 && Number(r.touristTaxTotal || 0) > 0) {
    inComplementItems.push({ label: isEn ? 'Tourist tax' : 'Taxe de séjour', amount: Number(r.touristTaxTotal || 0) });
  } else if (Number(r.touristTaxAddedGuestsAmount || 0) > 0) {
    inComplementItems.push({ label: addedGuestsTaxLabel, amount: Number(r.touristTaxAddedGuestsAmount) });
  }
  // specs/emails/j2-email-coffee-and-sas-complement.md — render the complement like the SAS check-in recap:
  // one itemised line per prestation (« label : qté × prix = total », or « label : total » without a
  // meaningful quantity) + a Total. When the caller passes the arrival-SAS breakdown
  // (`arrivalComplementDetail` = the SAME source of truth as the SAS: buildArrivalComplementDetail),
  // it's COMPLETE (options + resources + tourist-tax-in-complement + a « Complément d'arrivée »
  // remainder) and carries qty/unitPrice/kind. The inline `inComplementItems` list is the fallback for
  // callers that don't provide the detail — topped up with a remainder line so it still sums to the total.
  const sasDetailLines = Array.isArray(arrivalComplementDetail?.detail) ? arrivalComplementDetail.detail : null;
  const usingSasDetail = sasDetailLines && sasDetailLines.length > 0;
  let noticeLines;
  if (usingSasDetail) {
    noticeLines = sasDetailLines
      // Pricing-components rule 104 (loop t5 S5-3) — a « Déjà réglé » credit line is listed with its negative amount: the lines sum to the total.
      .filter((it) => Number(it.amount) > 0 || (it.kind === 'credit' && Number(it.amount) < 0))
      .map((it) => ({
        kind: it.kind, addedGuests: Boolean(it.addedGuests), label: safeStr(it.label).trim(), qty: Number(it.qty || 1), unitPrice: Number(it.unitPrice || 0), amount: round2c(it.amount),
        // specs/sas/arrival-complement-gap-lines.md rule 6 — the gap lines carry their detail and their English label, shaped by the server.
        ...(it.detail ? { detail: safeStr(it.detail).trim(), detailEn: safeStr(it.detailEn || it.detail).trim() } : {}),
        ...(it.labelEn ? { labelEn: safeStr(it.labelEn).trim() } : {}),
        ...(it.kind === 'credit' ? { paidLabels: Array.isArray(it.paidLabels) ? it.paidLabels.map((name) => safeStr(name).trim()) : [] } : {}),
      }));
  } else {
    noticeLines = inComplementItems
      .filter((it) => it.label && it.amount > 0)
      .map((it) => ({ kind: 'option', label: it.label, qty: 1, unitPrice: 0, amount: round2c(it.amount) }));
    const listed = round2c(noticeLines.reduce((s, l) => s + l.amount, 0));
    const rem = round2c(complementAmountNum - listed);
    if (rem > 0.01) noticeLines.push({ kind: 'remainder', label: "Complément d'arrivée", qty: 1, unitPrice: rem, amount: rem });
  }
  // System labels are localised per language; item titles pass through (EN option-title localisation
  // is out of scope, spec §8).
  const localizedComplementLabel = (l) => {
    if (l.kind === 'tax' && l.addedGuests) return addedGuestsTaxLabel;
    if (l.kind === 'tax') return isEn ? 'Tourist tax' : 'Taxe de séjour';
    if (l.kind === 'remainder') return isEn ? 'Arrival balance' : "Complément d'arrivée";
    if (isEn && l.labelEn) return l.labelEn;
    if (l.kind === 'installmentRest') return isEn ? 'Rest of the payment schedule' : l.label;
    if (l.kind === 'credit' && isEn) return `Already paid${l.paidLabels && l.paidLabels.length ? ` (${l.paidLabels.join(', ')})` : ''}`;
    return l.label;
  };
  const complementSep = isEn ? ': ' : ' : ';
  // Rule 13 — the lines of one article read as one entry: « Bière locale : 3 × 6,50 € = 19,50 € », or
  // « 1 × 6,50 € + 2 × 7,00 € = 20,50 € » when the lines were sold at different prices.
  const groupedNoticeLines = () => {
    const groups = [];
    for (const l of noticeLines) {
      const group = ['option', 'resource', 'custom'].includes(l.kind) ? groups.find((g) => g.kind === l.kind && g.label === l.label) : null;
      if (group) { group.amount = round2c(group.amount + l.amount); group.parts.push([l.qty, l.unitPrice]); } else groups.push({ ...l, parts: [[l.qty, l.unitPrice]] });
    }
    return groups;
  };
  const complementLineText = (l) => {
    const label = localizedComplementLabel(l);
    // The accommodation and the tax of a gap name their arithmetic (« 1 × 25 € × 2 nuits ») instead of a quantity.
    if ((l.kind === 'gapAccommodation' || l.kind === 'gapTax' || l.kind === 'planTax') && l.detail) return `- ${label}${complementSep}${isEn ? l.detailEn : l.detail} = ${money(l.amount)}`;
    const units = new Set(l.parts.map(([, unit]) => unit));
    if (l.parts.length > 1 && l.parts.every(([, unit]) => unit > 0)) {
      const shown = units.size === 1 ? [[l.parts.reduce((sum, [qty]) => sum + qty, 0), l.parts[0][1]]] : l.parts;
      return `- ${label}${complementSep}${shown.map(([qty, unit]) => `${qty} × ${money(unit)}`).join(' + ')} = ${money(l.amount)}`;
    }
    return (l.qty > 1 && l.unitPrice > 0)
      ? `- ${label}${complementSep}${l.qty} × ${money(l.unitPrice)} = ${money(l.amount)}`
      : `- ${label}${complementSep}${money(l.amount)}`;
  };
  // Only itemise when there's at least one identifiable prestation (option / resource / tax). A pure
  // accommodation auto-gap (a lone « remainder » line, or nothing) → the one-line amount sentence, which
  // is also what the SAS recap shows (no line items then).
  const hasRealItems = noticeLines.some((l) => l.kind !== 'remainder' && l.kind !== 'credit');
  let complementNotice = '';
  const whenEn = complementAtCheckout ? 'on departure' : 'on arrival';
  const whenFr = complementAtCheckout ? 'à votre départ' : 'à votre arrivée';
  if (complementToCollect && hasRealItems) {
    const intro = isEn
      ? `A balance is payable directly on site ${whenEn}:`
      : `Un complément est à régler directement sur place ${whenFr} :`;
    const totalLine = isEn
      ? `Total: ${money(complementAmountNum)}`
      : `Total : ${money(complementAmountNum)}`;
    complementNotice = [intro, ...groupedNoticeLines().map(complementLineText), totalLine].join('\n');
  } else if (complementToCollect) {
    complementNotice = isEn
      ? `A balance of ${money(complementAmountNum)} is payable directly on site ${whenEn}.`
      : `Un complément de ${money(complementAmountNum)} est à régler directement sur place ${whenFr}.`;
  }

  // Spec §4.4: cautionNotBanked = cautionAmount > 0 AND depositPaid != 1. Pragmatic proxy
  // until a dedicated cautionMethod column lands. Also suppressed once the caution has been
  // RECEIVED (`cautionReceived = 1`): if the operator already has the caution in hand, no arrival
  // email should ask the guest to bring it (2026-06-22 fix — was reminding on a received caution).
  // specs/payments/payment-schedule-and-cancellation.md §3.3 + §3.7 — the day an unpaid solde costs the stay, derived from the
  // property's own delay. The sum kept is the cancellation's own figure (rule 61, utils/cancellationKeptForEmail),
  // handed in by the sender: the e-mail never works it out.
  const cancelOnDate = resolveCancelOn({
    balanceDueDate: r.balanceDueDate,
    cancelAfterBalanceDueDays: p.cancelAfterBalanceDueDays,
  });
  const retainedDepositAmount = Math.max(0, roundMoneyOrZero(cancellationKept));

  const cautionReceivedFlag = Number(r.cautionReceived || 0) === 1;
  // specs/payments/caution-live-from-property.md §3 — caution is live from the property's current
  // defaultCautionAmount until received, then frozen to the collected amount on the reservation.
  // A caution the owner never stated (specs/emails/guest-email-texts-made-simple.md rule 28) is no caution, and neither is one the
  // check-in answered « Non » (specs/sas/arrival-departure-sas.md rule 31).
  // Composed-stay-guest-lifecycle rule 6 — a composed stay asks its composer's sum, not the lead property's default.
  const composedCaution = cautionReceivedFlag ? null : cautionOfStay(r.id);
  const cautionAmountNum = cautionReceivedFlag
    ? Number(r.cautionAmount || 0)
    : ((pendingFactsOf(p).has('caution') || Number(r.cautionWaived || 0) === 1) ? 0 : Number(composedCaution != null ? composedCaution : (p.defaultCautionAmount || 0)));
  const cautionNotBanked = cautionAmountNum > 0 && Number(r.depositPaid || 0) !== 1 && !cautionReceivedFlag;
  // Precise caution signal for the J-1 reminder (specs/emails/j1-arrival-reminder-email.md §3 rule 5):
  // the caution cheque is still owed when an amount is due AND it has not been received yet.
  const cautionNotReceived = cautionAmountNum > 0 && !cautionReceivedFlag;

  // Baby-bed notice for the J-7 reminder (specs/emails/j7-email-baby-beds.md). Only relevant when the
  // booking has at least one baby. If baby beds are provided → tell the guest how many; if the
  // booking has babies but NO baby bed (none left for the dates) → ask them to bring their own.
  const babiesNum = Number(r.babies || 0);
  const babyBedsNum = Number(r.babyBeds || 0);
  const hasBabyBedNotice = babiesNum > 0;
  let babyBedNotice = '';
  if (isEn) {
    const babiesPart = babiesNum > 1 ? 'babies' : 'a baby';
    if (babiesNum > 0 && babyBedsNum > 0) {
      babyBedNotice = babyBedsNum > 1
        ? `You are travelling with ${babiesPart}: ${babyBedsNum} baby cots are provided.`
        : `You are travelling with ${babiesPart}: a baby cot is provided.`;
    } else if (babiesNum > 0) {
      babyBedNotice = `You are travelling with ${babiesPart}: we no longer have a baby cot available for your dates. Please plan to bring your own.`;
    }
  } else if (babiesNum > 0 && babyBedsNum > 0) {
    const babiesPart = babiesNum > 1 ? 'des bébés' : 'un bébé';
    babyBedNotice = babyBedsNum > 1
      ? `Vous voyagez avec ${babiesPart} : ${babyBedsNum} lits bébé vous sont fournis.`
      : `Vous voyagez avec ${babiesPart} : un lit bébé vous est fourni.`;
  } else if (babiesNum > 0) {
    const babiesPart = babiesNum > 1 ? 'des bébés' : 'un bébé';
    babyBedNotice = `Vous voyagez avec ${babiesPart} : nous ne disposons plus de lit bébé disponible pour vos dates. Merci de prévoir d'en apporter un.`;
  }

  // specs/emails/site-quote-email.md rules 14, 14e — what the quote's payment looks like: the site's own decision
  // (one acompte or the single payment), and whether a three-instalment plan would have room. Only a devis asks.
  const isQuote = r.kind === 'devis';
  const isSinglePayment = isQuote && publicPaymentModeOf(p.depositEnabled, Math.round(Number(r.depositAmount || 0) * 100)) === 'full';
  // Rule 20 of domain-privatization — a composed stay owes its plugin's schedule (a composer reads its own database: this builder has none to give).
  // specs/payments/quote-full-or-installments.md rules 12-14 — what a mail that asks for money says of the other way to pay, and what a devis offers.
  // The bank details come from Établissement (absent without an IBAN); the reference is the one of THIS payment — the sender overrides it per send
  // like `paymentAmount`; this default keeps the previews and the plain sends right.
  const bankIban = safeStr(settings.companyIban).trim();
  const bankTransfer = bankIban.length > 0;
  const referenceNumber = referenceNumberOfRow(r);
  const asksDeposit = Number(r.depositAmount || 0) > 0 && Number(r.depositPaid || 0) !== 1;
  const defaultSuffix = installment ? installmentSuffix(installment.number, installment.count)
    : (asksDeposit ? 'ACOMPTE' : (Number(r.depositAmount || 0) > 0 ? 'SOLDE' : 'INTEGRAL'));
  // specs/payments/quote-installments-switch.md rules 2-3 — the devis's own switch and count, else the general setting and 3.
  const quoteChoice = resolveQuoteInstallments({
    stored: r.quoteInstallmentsOffered == null ? null : Number(r.quoteInstallmentsOffered),
    storedCount: r.quoteInstallmentsCount,
    general: Number(settings.quoteInstallmentsEnabled) === 1,
  });
  const offer = isQuote ? buildPaymentOffer({
    enabled: quoteChoice.enabled,
    count: quoteChoice.count,
    direct: true, // a devis is read as a direct sale (devis-single-payment rule 23)
    open: !r.convertedReservationId && String(r.devisStatus || 'draft') !== 'converted',
    startDate: r.startDate,
    validUntil: r.validUntil,
    today: today || reservationHelpers.getTodayIsoDate(),
    totalAmount: roundMoneyOrZero(Number(r.depositAmount || 0) + Number(r.balanceAmount || 0)),
    referenceNumber,
  }) : null;
  const offersInstallments = Boolean(offer && offer.installments);
  // specs/emails/site-quote-email.md rule 14h — the recap's total, tourist tax included; a tax the guest settles on arrival (forced to the complement, or a
  // named channel whose platform does not collect it: the engine's two cases, read from the stored row) is named so the total still meets acompte + solde.
  const touristTaxNum = roundMoneyOrZero(Number(r.touristTaxTotal || 0));
  const touristTaxOnArrival = touristTaxNum > 0 && (Number(r.touristTaxInComplement || 0) === 1 || (saleChannel(r.platform).namedChannel
    && !isPlatformCollectingTouristTax(require('../../../database'), r.propertyId, String(r.platform || '').trim().toLowerCase(), r.touristTaxModeSnapshot)));
  const stayTotalWithTax = money(roundMoneyOrZero(Number(r.finalPrice || 0) + touristTaxNum))
    + (touristTaxOnArrival ? (isEn ? ` (of which ${money(touristTaxNum)} tourist tax paid on site)` : ` (dont ${money(touristTaxNum)} de taxe de séjour à régler sur place)`) : '');
  const quoteOfferVars = {
    quoteFullAmount: '', quoteFullDueDate: '', quoteFullReference: '',
    quoteInstallment1Amount: '', quoteInstallment1DueDate: '', quoteInstallment1Reference: '',
    quoteInstallment2Amount: '', quoteInstallment2DueDate: '', quoteInstallment2Reference: '',
    quoteInstallment3Amount: '', quoteInstallment3DueDate: '', quoteInstallment3Reference: '',
    quoteInstallmentsCount: '', quoteInstallmentsSchedule: '',
    // The single « dates not held » sentence of the quote mail: the stay, the deposit, or either when both options are offered.
    datesNotHeldNotice: datesNotHeldSentence(offersInstallments ? 'both' : isSinglePayment ? 'stay' : 'deposit', isEn ? 'en' : 'fr'),
  };
  if (offer) {
    quoteOfferVars.quoteFullAmount = money(offer.full.amount);
    quoteOfferVars.quoteFullDueDate = formatDateLong(offer.full.dueDate, L);
    quoteOfferVars.quoteFullReference = safeStr(offer.full.reference);
    (offer.installments || []).forEach((item) => {
      quoteOfferVars[`quoteInstallment${item.number}Amount`] = money(item.amount);
      quoteOfferVars[`quoteInstallment${item.number}DueDate`] = formatDateLong(item.dueDate, L);
      quoteOfferVars[`quoteInstallment${item.number}Reference`] = safeStr(item.reference);
    });
    // Rule 10 — the whole schedule as one multi-line token (the template engine has no loop).
    if (offer.installments) {
      quoteOfferVars.quoteInstallmentsCount = String(offer.installments.length);
      quoteOfferVars.quoteInstallmentsSchedule = offer.installments.map((item) => {
        const last = item.number === offer.installments.length;
        const name = isEn ? (item.number === 1 ? 'Deposit' : last ? 'Balance' : `Instalment ${item.number}`) : item.label;
        const date = formatDateLong(item.dueDate, L);
        return isEn
          ? `- ${name}: ${money(item.amount)} due by ${date} (reference: ${safeStr(item.reference)})`
          : `- ${name} : ${money(item.amount)} jusqu'au ${date} (libellé : ${safeStr(item.reference)})`;
      }).join('\n');
    }
  }

  return {
    vars: {
      // specs/emails/guest-email-sequence.md §3.5 — composed per-property paragraphs of the sequence. Spread
      // first so no existing token can ever be shadowed by them.
      ...stayContent.vars,
      // Client
      clientFirstName: firstName,
      clientLastName:  lastName,
      clientFullName:  fullName,
      clientEmail:     safeStr(c.email),
      clientPhone:     safeStr(c.phone),
      clientAddress:   joinAddress(c),
      // Reservation
      reservationNumber: safeStr(r.reservationNumber),
      startDate:    formatDateLong(r.startDate, L),
      endDate:      formatDateLong(r.endDate, L),
      checkInTime,
      checkOutTime,
      nights:       String(nights),
      adultsCount:  String(Number(r.adults || 0)),
      teensCount:   String(Number(r.teens || 0)),
      childrenCount:String(Number(r.children || 0)),
      babiesCount:  String(Number(r.babies || 0)),
      totalGuests:  String(totalGuests),
      // Property
      propertyName:        safeStr(p.name),
      propertyWithArticle: formatPropertyWithArticle(p.name, p.nameArticle, L),
      // The arrival address, else the company's (specs/emails/guest-email-texts-made-simple.md rule 3).
      propertyAddress:     stayContent.vars.propertyAddress,
      // Financial
      finalPrice:      money(Number(r.finalPrice || 0)),
      stayTotalWithTax,
      depositAmount:   money(Number(r.depositAmount || 0)),
      depositDueDate:  formatDateLong(r.depositDueDate, L),
      validUntil:      formatDateLong(r.validUntil, L), // devis validity date — used by the deposit reminder
      quoteNumber:     safeStr(r.devisNumber),
      partyLabel:      formatParty(r, L),

      balanceAmount:   money(Number(r.balanceAmount || 0)),
      // specs/payments/online-payment-notices.md rule 9 — what the « Solde reçu » receipt names: a stay with a plan has a balance of 0
      // (rule 5 of the plan), so it names what the plan collected; any other stay, its balance.
      balanceReceivedAmount: money(Number(r.installmentsTarget || 0) > 0 ? Number(r.installmentsPaidAmount || 0) : Number(r.balanceAmount || 0)),
      balanceDueDate:  formatDateLong(r.balanceDueDate, L),
      // specs/payments/payment-schedule-and-cancellation.md §3.7 rule 43 — the date an unpaid solde costs the
      // stay, and what would then be kept. Both derived server-side so no email ever does date math.
      cancelOnDate:    formatDateLong(cancelOnDate, L),
      retainedDepositAmount: money(retainedDepositAmount),
      cautionAmount:   money(cautionAmountNum),
      complementAmount: money(complementAmountNum),
      complementNotice,
      // Online payment link — empty by default; the sender injects the real URL per-send via
      // `extraContext` (the link is created on demand, it is not a reservation column).
      paymentLink:     '',
      // specs/payments/payment-link-lifecycle.md rule 36 — the end of validity of that link, filled with it.
      paymentLinkValidUntil: '',
      paymentLinkAmount: '',
      // The quote's two payment links (rule 12) — filled by the send, like `paymentLink`.
      fullPaymentLink: '',
      depositInstallmentLink: '',
      // The bank-transfer block (rules 12-13): IBAN, BIC, account holder and the reference of this payment; empty without an IBAN.
      bankIban,
      bankBic: safeStr(settings.companyBic).trim(),
      bankAccountName: bankAccountHolderOf(settings),
      transferReference: bankTransfer && referenceNumber ? buildReference(referenceNumber, offersInstallments ? 'INTEGRAL' : defaultSuffix) : '',
      ...quoteOfferVars,
      // specs/payments/deposit-blocks-the-dates.md rule 11 — what THIS request asks the guest to pay: the
      // acompte when there is one, the solde otherwise (a last-minute stay owes a single payment, tourist
      // tax included and arrival complement excluded — rule 18). The sender overrides it per-send with the
      // amount the payment link actually charges; this default keeps template previews meaningful.
      paymentAmount:   money(Number(r.depositAmount || 0) > 0 ? Number(r.depositAmount || 0) : Number(r.balanceAmount || 0)),
      // specs/payments/direct-installments.md rule 21 — the installment this request asks for, and the whole plan.
      // Empty outside an installment request (the plan is read by the sender, never derived here).
      installmentNumber:   installment ? String(installment.number) : '',
      installmentCount:    installment ? String(installment.count) : '',
      // specs/payments/quote-full-or-installments.md rule 8 — in the installment mails the last one is the « solde », every other one « échéance N » (the first included), in the guest's language.
      installmentLabel:    installment ? (installment.number === installment.count ? (isEn ? 'balance' : 'solde') : `${isEn ? 'instalment' : 'échéance'} ${installment.number}`) : '',
      installmentAmount:   installment ? money(installment.amount) : '',
      installmentDueDate:  installment ? formatDateLong(installment.dueDate, L) : '',
      installmentSchedule: installment ? installment.schedule.map((line) => {
        const state = line.paid ? (isEn ? 'paid' : 'réglée') : '';
        // Rule 8 — the last installment is the « Solde », every other one « Échéance N ».
        const label = line.number === installment.count ? (isEn ? 'Balance' : 'Solde')
          : `${isEn ? 'Instalment' : 'Échéance'} ${line.number}`;
        return `${label} · ${formatDateLong(line.dueDate, L)} · ${money(line.amount)}${state ? ` · ${state}` : ''}`;
      }).join('\n') : '',
      // Lists
      optionsList,
      reservedOptionsList,
      resourcesList,
      nordicBathSchedule,
      nordicBathReminder,
      bedConfig: formatBedConfig({
        singleBeds: r.singleBeds, doubleBeds: r.doubleBeds, babyBeds: r.babyBeds,
      }, L),
      babyBedNotice,
      // Company
      companyName:  safeStr(settings.companyName),
      companyPhone: safeStr(settings.companyPhone),
      companyEmail: safeStr(settings.companyEmail),
      // Email sender display name — the resolved identity (specs/settings/settings-rationalization.md rule 12):
      // the override, else the legal company name. Used for the email signature.
      senderName:   resolveEmailIdentity(settings).fromName,
      // specs/reservations/terms-acceptance-record.md rule 26 — the online CGV pinned to the version the guest
      // accepted (else the current one). Empty when no version is published or no site is known.
      cgvUrl: buildCgvUrl(settings, termsVersion),
      // Variables of plugin modules (specs/plugins/plugins-phase-1-sdk.md rule 10), e.g. the gate key's
      // `gateAccessCode` / `gateAccessUrl`. Empty for an inactive plugin, so a stored template never
      // shows its data.
      ...((pluginContext && pluginContext.tokens) || {}),
    },
    flags: {
      ...stayContent.flags,
      hasReservationNumber: safeStr(r.reservationNumber).trim().length > 0,
      // specs/emails/guest-email-texts-made-simple.md rule 8 — a sentence built on the phone is left out
      // while the phone is empty, never printed with a hole.
      hasCompanyPhone: safeStr(settings.companyPhone).trim().length > 0,
      hasCgvUrl: Boolean(buildCgvUrl(settings, termsVersion)),
      // A sum the cancellation keeps (rule 61) — the notice only mentions one when there is one (rule 27: an unpaid
      // acompte keeps nothing).
      hasRetainedDeposit: retainedDepositAmount > 0,
      hasBedLinenOption,
      hasCleaningOption,
      bedLinenProvidedByDefault: bedLinenProvided,
      bedLinenBringYourOwn,
      cautionNotBanked,
      cautionNotReceived,
      complementToCollect,
      hasOptions,
      hasReservedOptions,
      hasResources,
      hasNordicBath,
      hasBabyBedNotice,
      hasPaymentLink: false, // overridden per-send via extraContext when a payment link is attached
      hasPaymentLinkValidUntil: false, // with it, when the link's end is known (specs/payments/payment-link-lifecycle.md rule 59)
      isSinglePayment,
      offersInstallments,
      bankTransfer,
      // The two link slots of the quote's choices — the send fills the link and turns the flag on (lot 2); empty-safe until then.
      hasFullPaymentLink: false,
      hasDepositInstallmentLink: false,
      // The quote e-mail's own flags (specs/emails/site-quote-email.md rules 4, 14): the send turns them on with the link.
      hasDepositLink: false,
      hasFullLink: false,
      asksToReply: false,
      isQuoteUpdate: false,
      // genericity-4 — what the app link of this stay really opens on (the plugins' own judgement), so « Lien de l'application » promises only that.
      appHasGate: Boolean(pluginContext && pluginContext.flags && pluginContext.flags.hasStayAppGate && pluginContext.flags.hasGateAccess),
      appHasShop: Boolean(pluginContext && pluginContext.flags && pluginContext.flags.hasStayAppShop),
      ...((pluginContext && pluginContext.flags) || {}),
    },
  };
}

module.exports = {
  buildContext,
  normaliseLang,
  buildCgvUrl,
  // Exposed for tests.
  __test: { formatBedConfig, joinAddress, diffDays, formatPropertyWithArticle },
};
