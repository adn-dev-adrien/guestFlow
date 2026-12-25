/**
 * The website's booking of a session outside a stay (specs/site/site-outside-resource-booking.md rules 1-13, 16-17, §4.4): which resources are on offer, the free starts of a duration with what
 * each would cost, the recap of a choice, and the confirmation — which holds the slot for 15 minutes and sends the visitor to the bank. Nothing is booked before the bank confirms (`paid`).
 *
 *   resources()                                         → [{ id, name, blurb, fromCents, minMinutes, stepMinutes, maxMinutes, maxPeople, includedPeople?, extraPersonCents?, horizonUntil, termsVersionId, addOns: [{ articleRef, label, maxQty, unitLabel, linear, prices, category, alwaysVisible }], addOnGroups: [{ category, articleRefs }] }]
 *   slots({ resourceId, from, to, minutes })            → { horizonUntil, days: [{ date, slots: [{ start, end, dueCents, evening } | { start, end, taken: true }] }] }, the days with a free start only (rules 5, 6)
 *   quote({ resourceId, start, minutes, people?, addOns?, promoCode?, visitor?, language? }) → { date, start, end, parts, extras, dueCents, vat, promoCodeTargets, promo?, promoRefusal? }   `promoCode` is judged on what the session costs (specs/site/promo-codes.md rule 14); a refused one never fails the quote   `people` re-prices the equipment per person (specs/resources/per-person-equipment.md rules 8-9), merged into `parts`
 *   confirm({ resourceId, start, minutes, addOns?, people, firstName, lastName, email, phone, termsVersionId, visitor, returnUrl?, language? }) → { payUrl, heldUntil, dueCents }   `language` (`fr` | `en`) is stored on the order: its confirmation leaves in it
 *   paid({ ref, linkId, amountCents })                  the bank confirmed: book the session, or flag the money « à rembourser » (rule 13)
 *   status(ref)                                         → { state, resourceName, date, start, end, people, recap } for the return page (rule 16)
 *   lapseDue()                                          the job: 15 minutes ended unpaid, the slot is free again
 *   resendConfirmation({ mailKey, to })                 « Renvoyer » of the history (specs/emails/outside-stay-email-log.md rule 9): the confirmation again, in the order's language, to the same address;
 *                                                       an old row of a team-made booking (`session-booking:booking-<id>`) goes out as the link mail (`sendAppLink`)
 *   sendAppLink({ bookingId, to })                      « Envoyer par e-mail » of the « Mon bain » QR (specs/guest-app/guest-app-link-email.md rules 4, 7): the template `guest_app_link` with the session's link, its day and hours
 *   resendAppLink({ mailKey, to })                      « Renvoyer » of such a row (`guest-app-link:<bookingId>`): the link mail again, with the link as it stands
 *
 * Every price is the engine's (the booking offer's quote, then the core's sale quote): the visitor's browser computes nothing. The one place that books is `bookOutside`.
 */

const sdk = require('../sdk');
const texts = require('./publicTextsEn');
const { sessionModesOf, isOfferedOnline } = require('./sessionQuote');
const { toMinutes } = require('./hourlyPricing');
const { isValidEmailAddress } = require('../sdk').coreModule('emailAddress');
const { readBilling } = require('../sdk').coreModule('billingAddress');
const { horizonUntil } = require('./horizon');
const { HOLD_MINUTES } = require('./holdsModel');
const { refundNotice, requestNotice, mailFailedNotice } = require('./sessionNotices');
const { sessionFacts, frDate } = require('./sessionFacts');
const { withDiscount } = require('./promoDiscount');
const { momentOfSession } = require('./momentClock');

const promoCodes = sdk.coreModule('promoCodes');
const PROMO_KIND = 'session';
const MAX_PROMO = 60;

const MAX_SPAN_DAYS = 62;
const DEFAULT_MAX_PEOPLE = 20;
const MAX_ADDON_QTY = 10;
const PHONE = /^[0-9+().\s-]{6,30}$/;
const START = /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d)$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const BAND_WORDS = Object.freeze({ day: 'journée', evening: 'soirée' });
const CLOCK_RANGE = /(\d{2}:\d{2})–(\d{2}:\d{2})/;
const UNAVAILABLE = 'Cette activité ne se réserve pas en ligne pour le moment.';

const refuse = (code, message, status = 400, extra = {}) => ({
  ok: false, status, code, message, ...extra,
});

const longDate = (iso) => new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
}).format(new Date(`${iso}T12:00:00Z`));

const longDay = (iso) => new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
}).format(new Date(`${iso}T12:00:00Z`));

const asInt = (v) => (typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v);

/** The link of « Mon bain » for a booking, from the provider a live plugin declared; '' when there is none. */
const defaultAppUrlOf = (bookingId) => {
  const app = sdk.core.outsideSessionApp();
  return app ? String(app.urlOf(bookingId) || '') : '';
};

function createPublicSessionService({
  db, offer, orders, terms, payments, engine, suggest, notify, sendTemplate, address, companyName, basketSource, appUrlOf = defaultAppUrlOf, names = (lang) => sdk.coreModule('translationResolver').forLang(lang), money = (cents) => sdk.coreModule('emailMoney').emailAmount(cents / 100, 'en'), now = () => new Date(), transaction = (fn) => db.transaction(fn)(),
  invoiceFile = async () => null, invoiceIssuing = () => Promise.resolve(), invoiceMailed = () => {}, invoiceWaitMs = 30 * 1000, invoiceEveryMs = undefined,
  resendOwnerOf = (kind) => { const registry = require('../sdk/registry'); const found = registry.all().find((p) => p.resendHandlers && p.resendHandlers.has(kind) && registry.isLive(p.id)); return found ? found.resendHandlers.get(kind) : null; },
}) {
  const addOnPricing = sdk.coreModule('addOnPricing').createAddOnPricing({ engine });
  const resourceOf = (id) => db.prepare('SELECT * FROM read_resources WHERE id = ?').get(Number(id)) || null;
  const maxPeopleOf = (resource) => (Number(resource.sessionMaxPeople) > 0 ? Number(resource.sessionMaxPeople) : DEFAULT_MAX_PEOPLE);
  const bandAt = (resource, clock) => (sessionModesOf(resource).some((m) => m.band === 'evening') && toMinutes(clock) >= toMinutes(resource.hourlyEveningStart) ? 'evening' : 'day');

  // ── what the page reads first ────────────────────────────────────────────────────────────────────────────────────────

  /** What the visitor may add to the session, each with the price the engine gives for 1 … n units (the page multiplies nothing), by the function a campaign's add-ons use; one the engine cannot price at all is left out. */
  const addOnsOffered = (resource) => addOnPricing.priced(suggest(resource.id).map((entry) => ({
    articleRef: entry.articleRef, label: entry.label, maxQty: Math.min(entry.max || MAX_ADDON_QTY, MAX_ADDON_QTY),
  }))).map((entry) => ({ ...entry, maxQty: entry.prices.length }));

  /** The offered add-ons and their groups, the page draws both as given (rule 46 of specs/site/site-outside-resource-booking.md). */
  const addOnsWithGroups = (addOns) => ({ addOns, addOnGroups: sdk.coreModule('addOnPricing').groupsOf(addOns) });

  /** specs/resources/per-person-equipment.md rule 35 — the people the session price covers and what each one beyond pays (the engine's price of one unit), or nothing without equipment. */
  function partyPriceOf(resource) {
    const limits = offer.limits({ resourceId: resource.id });
    const included = limits.ok && limits.equipment ? limits.equipment.included : null;
    if (!included) return {};
    const one = offer.equipmentFor({ resourceId: resource.id, people: included + 1 });
    return one.ok && one.line ? { includedPeople: included, extraPersonCents: one.line.totalCents } : {};
  }

  function resources() {
    const rows = db.prepare("SELECT * FROM read_resources WHERE priceType = 'per_hour' AND showsPlanningCard = 1 AND sellableExternally = 1 ORDER BY name, id").all().filter(isOfferedOnline);
    const version = terms.current('resource');
    return rows.map((resource) => {
      const modes = sessionModesOf(resource, { period: 'any' }).filter((mode) => mode.sellable);
      return {
        id: resource.id,
        name: resource.name,
        blurb: resource.note || '',
        fromCents: Math.min(...modes.map((mode) => mode.rateCents)),
        minMinutes: modes[0].minimumMinutes,
        stepMinutes: modes[0].slotMinutes,
        maxMinutes: toMinutes(resource.closeTime || '23:59') - toMinutes(resource.openTime || '00:00'),
        maxPeople: maxPeopleOf(resource),
        ...partyPriceOf(resource),
        horizonUntil: horizonUntil(resource, now()),
        termsVersionId: version ? version.id : null,
        ...addOnsWithGroups(addOnsOffered(resource)),
      };
    });
  }

  // A dateless quote at the opening hour judges the length against the week's day band; a band sold in one period only, or a short day band, is judged by each placed slot's own quote instead.
  const SESSION_JUDGED_BY_ITS_SLOT = new Set(['SESSION_AFTER_CLOSE', 'SESSION_BAND_NOT_SOLD', 'SESSION_OUT_OF_BAND']);

  /** The resource a request names, or the refusal; and the duration judged by the session rules (step, minimum, close). */
  function sessionOf(resourceId, minutes) {
    const resource = resourceOf(resourceId);
    if (!isOfferedOnline(resource)) return refuse('RESOURCE_UNAVAILABLE', UNAVAILABLE, 409);
    const length = asInt(minutes);
    if (!Number.isInteger(length) || length <= 0) return refuse('SESSION_MINUTES_INVALID', 'Durée invalide.');
    // The same engine path as every price of a session (gift-voucher-week-weekend-and-print rule 30): its refusal says whether the length suits the resource.
    const checked = engine.quote({
      lines: [{
        articleRef: `resource:${resource.id}`, session: { band: bandAt(resource, resource.openTime || '00:00'), start: resource.openTime || '00:00', minutes: length },
      }],
    });
    const refusal = checked.refusals && checked.refusals[0];
    if (refusal && !SESSION_JUDGED_BY_ITS_SLOT.has(refusal.code)) return refuse(refusal.code, refusal.message);
    return { ok: true, resource, minutes: length };
  }

  const crossesEvening = (line) => line.components.some((part) => part.key.startsWith('band:evening'));

  function slots({
    resourceId, from, to, minutes,
  }) {
    const found = sessionOf(resourceId, minutes);
    if (!found.ok) return found;
    if (!ISO_DATE.test(String(from)) || !ISO_DATE.test(String(to)) || to < from) return refuse('PERIOD_INVALID', 'Période invalide.');
    if (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > (MAX_SPAN_DAYS - 1) * 86400000) return refuse('PERIOD_TOO_LONG', `Période trop longue : ${MAX_SPAN_DAYS} jours au plus.`);
    const { resource } = found;
    const free = offer.freeSlots({
      resourceId: resource.id, from, to, minutes: found.minutes, includeTaken: true, customerChannel: true, now: now(),
    });
    if (!free.ok) return refuse(free.code, free.message, 409);
    if (from > free.horizonUntil) return refuse('BEYOND_HORIZON', `Réservable jusqu’au ${longDate(free.horizonUntil)}.`, 409, { horizonUntil: free.horizonUntil });
    // Quotes are kept per day and start, and only the ones that succeeded: a start whose quote failed is left out of that day alone.
    const priced = new Map();
    const memo = new Map();
    const priceOf = (start, date) => {
      const key = `${date}T${start}`;
      if (!priced.has(key)) {
        const answer = offer.quote({
          resourceId: resource.id, date, start, coveredBand: bandAt(resource, start), coveredMinutes: found.minutes, coveredPeriod: null, extraMinutes: 0, memo, customerChannel: true,
        });
        if (!answer.ok) return null;
        priced.set(key, { dueCents: answer.session.totalCents, evening: crossesEvening(answer.session.line) });
      }
      return priced.get(key);
    };
    const days = free.days.filter((day) => day.slots.some((slot) => !slot.taken)).map((day) => ({
      date: day.date,
      slots: day.slots.flatMap((slot) => {
        if (slot.taken) return [slot];
        const price = priceOf(slot.start, day.date);
        return price ? [{ ...slot, ...price }] : [];
      }),
    })).filter((day) => day.slots.some((slot) => !slot.taken));
    return { ok: true, data: { horizonUntil: free.horizonUntil, days } };
  }

  // ── the recap ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  // `listed: false` is the payment's reading of what was confirmed: the options the visitor chose stay what they were even when the operator has since changed the offered list; only their shape is judged.
  function addOnsOf(resource, asked, { listed = true } = {}) {
    if (asked === undefined || asked === null) return { value: [] };
    if (!Array.isArray(asked)) return { problem: refuse('ADDONS_INVALID', 'Options choisies : une liste est attendue.') };
    const offered = new Map(suggest(resource.id).map((entry) => [entry.articleRef, entry]));
    const value = [];
    for (const entry of asked) {
      const articleRef = entry && entry.articleRef;
      const qty = Number(asInt(entry && entry.qty === undefined ? 1 : entry && entry.qty));
      const known = offered.get(articleRef) || (listed ? null : { label: (entry && entry.label) || articleRef, max: MAX_ADDON_QTY });
      if (!known) return { problem: refuse('ADDON_NOT_OFFERED', 'Une option choisie n’est pas proposée.') };
      if (!Number.isInteger(qty) || qty < 1 || qty > Math.min(known.max || MAX_ADDON_QTY, MAX_ADDON_QTY)) return { problem: refuse('ADDON_QTY_INVALID', `Option choisie : la quantité de « ${known.label} » est invalide.`) };
      if (value.some((v) => v.articleRef === articleRef)) return { problem: refuse('ADDON_DUPLICATE', `Option choisie : « ${known.label} » figure deux fois.`) };
      value.push({ articleRef, label: known.label, qty });
    }
    return { value };
  }

  /** The party of a quote (rule 8): absent for an old connector (the price already includes `included` people), else a whole number from 1 to the resource's maximum. */
  function partyOf(resource, asked) {
    if (asked === undefined || asked === null || asked === '') return { value: null };
    const people = asInt(asked);
    if (!Number.isInteger(people) || people < 1 || people > maxPeopleOf(resource)) {
      return { problem: refuse('PEOPLE_INVALID', `Nombre de personnes : de 1 à ${maxPeopleOf(resource)}.`, 400, { field: 'people' }) };
    }
    return { value: people };
  }

  const partOf = (component) => {
    const [, band] = component.key.split(':');
    const range = CLOCK_RANGE.exec(component.label);
    return {
      label: `${range ? `${range[1]} – ${range[2]}` : component.label} · ${BAND_WORDS[band] || band}`, band, cents: component.amountCents,
    };
  };

  /**
   * The composition of a choice, priced by the engine. `checkSlot: false` is the confirmation of a payment, where the slot is judged by the booking itself.
   * → `{ ok: true, resource, date, time, endTime, fulfilments, lines, dueCents, view }` | a refusal.
   */
  function compose(request, { checkSlot = true, weekendWindow = null, holdRef = null } = {}) {
    const parts = START.exec(String(request.start || ''));
    if (!parts) return refuse('SLOT_INVALID', 'Créneau invalide.');
    const [, date, time] = parts;
    const found = sessionOf(request.resourceId, request.minutes);
    if (!found.ok) return found;
    const { resource, minutes } = found;
    const added = addOnsOf(resource, request.addOns, { listed: checkSlot });
    if (added.problem) return added.problem;
    const party = partyOf(resource, request.people);
    if (party.problem) return party.problem;
    // Rule 8 of specs/resources/hourly-weekend-window.md — an order is priced with the weekend window in force when it was made, and carries it until it is paid.
    const windowOfOrder = weekendWindow || offer.weekendWindow({ resourceId: resource.id });
    const priced = offer.quote({
      resourceId: resource.id, date, start: time, coveredBand: bandAt(resource, time), coveredMinutes: minutes, coveredPeriod: null, extraMinutes: 0, weekendWindow: windowOfOrder, excludeHoldRef: holdRef, customerChannel: true,
    });
    if (!priced.ok) return refuse(priced.code, priced.message, 409);
    if (checkSlot) {
      const free = offer.freeSlots({
        resourceId: resource.id, from: date, to: date, minutes, customerChannel: true, now: now(),
      });
      if (date > free.horizonUntil) return refuse('BEYOND_HORIZON', `Réservable jusqu’au ${longDate(free.horizonUntil)}.`, 409, { horizonUntil: free.horizonUntil });
      if (!free.days.some((day) => day.date === date && day.slots.some((slot) => slot.start === time))) return refuse('SLOT_TAKEN', 'Ce créneau n’est plus libre.', 409);
    }
    // Rules 5, 7, 27 — the equipment the party owes is a line of the sale the engine prices; the visitor reads it as its own « Personne supplémentaire » line.
    const owed = offer.equipmentFor({ resourceId: resource.id, people: party.value, fulfilmentRef: 'site:equipment' });
    if (!owed.ok) return refuse(owed.code, owed.message, 409);
    const fulfilments = [{ role: 'session', ...priced.session.line }, ...(owed.line ? [{ role: 'equipment', ...owed.line }] : [])];
    // Rule 5 of specs/options/option-day-evening-prices.md — the add-ons are priced at the session's moment: the band of its start, the period of the window of the order.
    const slot = momentOfSession(resource, { date, time, weekendWindow: windowOfOrder });
    const moment = slot ? { band: bandAt(resource, time), period: slot.period } : null;
    const lines = added.value.map((o) => ({ articleRef: o.articleRef, quantity: o.qty, ...(moment ? { moment } : {}), ...(checkSlot ? {} : { confirmed: true }) }));
    const answer = engine.quote({ lines, fulfilments: fulfilments.map(({ role, ...line }) => ({ ...line, fulfilmentRef: `site:${role}` })) });
    if (answer.status !== 200) return refuse('PRICE_UNAVAILABLE', answer.body && answer.body.error ? answer.body.error : 'Prix indisponible.', 409);
    if (answer.refusals.length) return refuse('PRICE_UNAVAILABLE', answer.refusals[0].message, 409);
    const free = answer.document.lines.slice();
    const take = (predicate) => { const index = free.findIndex(predicate); return index < 0 ? null : free.splice(index, 1)[0]; };
    const sessionRow = take((r) => r.fulfilmentRef === 'site:session');
    const equipmentRow = owed.line ? take((r) => r.fulfilmentRef === 'site:equipment') : null;
    const boughtRows = lines.map((o) => take((r) => r.articleKey === o.articleRef && !r.fulfilmentRef));
    if (!sessionRow || (owed.line && !equipmentRow) || boughtRows.includes(null)) return refuse('PRICE_UNAVAILABLE', 'Prix indisponible.', 409);
    const dueCents = answer.document.totals.totalCents;
    // Rules 27-29 — the lines the visitor reads, in order: the session, the extra people (no detail line), the add-ons. The payment link carries one item each.
    const extras = [
      ...(equipmentRow ? [{
        kind: 'equipment', articleRef: owed.line.articleRef, label: owed.label, detail: null, qty: equipmentRow.quantity, cents: equipmentRow.totalCents,
      }] : []),
      ...boughtRows.map((row) => ({
        articleRef: row.articleKey, label: row.label, detail: row.detail || null, qty: row.quantity, cents: row.totalCents,
      })),
    ];
    const payItems = [
      { title: `${resource.name} · ${longDay(date)}`, quantity: 1, totalCents: sessionRow.totalCents, vatRatePercent: Number(sessionRow.vatRate) || 0 },
      ...[...(equipmentRow ? [equipmentRow] : []), ...boughtRows].map((row) => ({
        title: row.label, quantity: row.quantity, totalCents: row.totalCents, vatRatePercent: Number(row.vatRate) || 0, ...(row.detail ? { description: row.detail } : {}),
      })),
    ].filter((item) => item.totalCents > 0); // a 0 € add-on is no item of the link (the provider refuses a 0 € item)
    return {
      ok: true,
      resource,
      minutes,
      date,
      time,
      endTime: priced.endTime,
      fulfilments,
      lines,
      addOns: added.value,
      weekendWindow: windowOfOrder,
      dueCents,
      totalCents: dueCents,
      payItems,
      view: {
        date,
        start: time,
        end: priced.endTime,
        parts: priced.session.line.components.map(partOf),
        extras,
        dueCents,
        vat: answer.document.vatByRate.map((row) => ({ rate: row.rate, cents: row.vatCents })),
      },
    };
  }

  /** The code typed with a quote or a confirmation: text only, in the page's language; null when there is none. */
  function promoOf(request) {
    const code = typeof request.promoCode === 'string' ? request.promoCode.trim().slice(0, MAX_PROMO) : '';
    return code ? { code, visitor: request.visitor || {}, lang: request.language === 'en' ? 'en' : 'fr' } : null;
  }

  /** Promo codes rules 5-8, 14 — the code judged on what the session costs; a session bought with a gift voucher takes none. → the provider's answer. */
  function judgePromo(typed, resourceId, baseCents) {
    const answer = promoCodes.judge({
      kind: PROMO_KIND, itemIds: [Number(resourceId)], code: typed.code, baseCents, visitor: typed.visitor, lang: typed.lang,
    });
    return answer.none ? promoCodes.unavailable(typed.lang) : answer;
  }

  /** The composition at its discounted price, from a judged answer. */
  const discounted = (composed, answer) => withDiscount(composed, {
    code: answer.code, label: answer.label, displayLabel: answer.displayLabel, cents: answer.discountCents,
  });

  function quote(request) {
    const composed = compose(request);
    if (!composed.ok) return composed;
    const typed = promoOf(request);
    const targets = { promoCodeTargets: promoCodes.targets() };
    if (!typed) return { ok: true, data: { ...composed.view, ...targets } };
    // The code is judged on the price; a refused one never fails the quote, the session stays priced and the refusal travels for the field to say.
    const answer = judgePromo(typed, composed.resource.id, composed.totalCents);
    if (!answer.ok || !(answer.discountCents > 0)) return { ok: true, data: { ...composed.view, ...targets, promoRefusal: promoCodes.refusalOf(answer) } };
    return { ok: true, data: { ...discounted(composed, answer).view, ...targets } };
  }

  // ── holding and linking ──────────────────────────────────────────────────────────────────────────────────────────────

  const holdRefOf = (order) => `site-session:${order.ref}`;
  const promoRefOf = (order) => `session:${order.ref}`;

  /** The 15 minutes ended (or the link could not be made): the slot is free again; an order already booked is never touched. */
  function lapse(order, reason) {
    transaction(() => {
      if (!orders.setState(order.ref, 'lapsed', reason)) return;
      offer.release(holdRefOf(order));
      // Promo codes rule 9 — an order that lapsed unpaid gives its held use back.
      if (order.promoCode) promoCodes.release(promoRefOf(order), reason);
    });
    if (order.linkId && payments.withdrawLink) payments.withdrawLink(order.linkId).catch(() => {});
  }

  function judged(request) {
    const firstName = typeof request.firstName === 'string' ? request.firstName.trim().slice(0, 80) : '';
    const lastName = typeof request.lastName === 'string' ? request.lastName.trim().slice(0, 80) : '';
    const email = typeof request.email === 'string' ? request.email.trim() : '';
    const phone = typeof request.phone === 'string' ? request.phone.trim() : '';
    const people = asInt(request.people);
    if (!firstName) return refuse('NAME_REQUIRED', 'Le prénom est demandé.', 400, { field: 'firstName' });
    if (!lastName) return refuse('NAME_REQUIRED', 'Le nom est demandé.', 400, { field: 'lastName' });
    if (!isValidEmailAddress(email)) return refuse('EMAIL_INVALID', 'Adresse e-mail invalide : vérifiez le @ et le domaine.', 400, { field: 'email' });
    if (!PHONE.test(phone)) return refuse('PHONE_INVALID', 'Numéro de téléphone invalide.', 400, { field: 'phone' });
    if (terms.current('resource') === null) return refuse('TERMS_UNPUBLISHED', 'Les conditions ne sont pas encore publiées : la réservation n’est pas ouverte.', 409, { field: 'terms' });
    const owed = terms.requireAccepted({ activity: 'resource', versionId: request.termsVersionId, subjectType: 'outsideBooking' });
    if (owed) {
      const current = terms.current('resource');
      return refuse(owed, owed === 'TERMS_OUTDATED' ? 'Les conditions ont changé : relire et accepter la dernière version.' : 'Les conditions doivent être acceptées.', 400, {
        field: 'terms', ...(owed === 'TERMS_OUTDATED' ? { currentVersionId: current.id, currentVersion: current.version } : {}),
      });
    }
    return {
      ok: true, firstName, lastName, email, phone, people,
    };
  }

  async function confirm(request) {
    const resource = resourceOf(request.resourceId);
    if (!isOfferedOnline(resource)) return refuse('RESOURCE_UNAVAILABLE', UNAVAILABLE, 409);
    const who = judged(request);
    if (!who.ok) return who;
    if (!Number.isInteger(who.people) || who.people < 1 || who.people > maxPeopleOf(resource)) {
      return refuse('PEOPLE_INVALID', `Nombre de personnes : de 1 à ${maxPeopleOf(resource)}.`, 400, { field: 'people' });
    }
    const gross = compose(request);
    if (!gross.ok) return gross;
    if (gross.totalCents <= 0) return refuse('PRICE_UNAVAILABLE', 'Prix indisponible.', 409);
    // Promo codes rule 6 — the code judged once more, authoritatively, on what the session costs now; the use itself is held inside the transaction below.
    const typed = promoOf(request);
    let composed = gross;
    let answer = null;
    if (typed) {
      answer = judgePromo(typed, resource.id, gross.totalCents);
      if (!answer.ok || !(answer.discountCents > 0)) return refuse(answer.code || 'PROMO_UNAVAILABLE', answer.message, answer.status || 422, { field: 'promoCode' });
      composed = discounted(gross, answer);
    }
    // Session-booking-billing-address rules 2-3 — the invoice's address is asked only when something is due; a connector older than the « Facturation » group sends none, and the placeholder covers it.
    let billed = null;
    if (composed.dueCents > 0 && request.billing !== undefined) {
      billed = readBilling(request.billing, { name: false });
      if (!billed.ok) return refuse('BILLING_INVALID', billed.message, 400, { field: billed.field });
    }
    const visitor = request.visitor || {};
    const heldUntil = new Date(now().getTime() + HOLD_MINUTES * 60 * 1000);
    let created;
    let announce = null;
    try {
      created = transaction(() => {
        const order = orders.insert({
          resourceId: resource.id,
          date: composed.date,
          startTime: composed.time,
          endTime: composed.endTime,
          minutes: composed.minutes,
          people: who.people,
          addOns: composed.addOns,
          recap: composed.view,
          firstName: who.firstName,
          lastName: who.lastName,
          email: who.email,
          phone: who.phone,
          termsVersionId: terms.current('resource').id,
          language: request.language === 'en' ? 'en' : 'fr',
          weekendWindow: composed.weekendWindow,
          userAgent: visitor.userAgent || null,
          ip: visitor.ip || null,
          dueCents: composed.dueCents,
          heldUntil,
          promoCode: answer ? answer.code : null,
          discountCents: answer ? composed.discount.cents : 0,
          billing: billed ? billed.value : null,
        });
        const slot = offer.hold({
          resourceId: resource.id, date: order.date, start: order.startTime, end: order.endTime, ref: holdRefOf(order), minutes: HOLD_MINUTES, customerChannel: true, now: now(),
        });
        if (!slot.ok) throw Object.assign(new Error(slot.code), { refusal: refuse(slot.code, slot.message, 409) });
        if (answer) {
          const held = promoCodes.hold({
            kind: PROMO_KIND,
            itemIds: [resource.id],
            code: typed.code,
            baseCents: gross.totalCents,
            ref: promoRefOf(order),
            subject: { label: `Séance du ${frDate(order.date)}`, clientName: nameOf(order), path: null },
            visitor: typed.visitor,
            lang: typed.lang,
          });
          if (!held.ok) throw Object.assign(new Error(held.code), { refusal: refuse(held.code || 'PROMO_UNAVAILABLE', held.none ? promoCodes.unavailable(typed.lang).message : held.message, held.status || 422, { field: 'promoCode' }) });
        }
        // Promo codes rule 14 — a session a code made free (0 € due): no payment link, booked at once, no tender; the sale at 0 carries the discount on its lines.
        if (composed.dueCents === 0) announce = bookOrder(order, composed, { tenders: [], stillHeld: true });
        return order;
      });
    } catch (error) {
      if (error && error.refusal) return error.refusal;
      throw error;
    }
    if (composed.dueCents === 0) {
      if (announce) announce();
      sendConfirmation(orders.find(created.ref), composed.view);
      const booked = orders.find(created.ref);
      return {
        ok: true, data: { booked: true, free: true, ref: created.ref, dueCents: 0, date: booked.date, start: booked.startTime, end: booked.endTime },
      };
    }
    let link;
    try {
      link = await payments.saleLink({
        source: basketSource,
        ref: created.ref,
        title: `${resource.name} · ${longDay(composed.view.date)}`,
        amountCents: composed.dueCents,
        validityMinutes: HOLD_MINUTES,
        ...(composed.payItems.reduce((sum, item) => sum + item.totalCents, 0) === composed.dueCents ? { items: composed.payItems } : {}),
      }, { redirectUrl: request.returnUrl ? `${request.returnUrl}${request.returnUrl.includes('?') ? '&' : '?'}gf_session=${created.ref}` : null });
    } catch (error) {
      lapse(created, 'link-failed');
      if (error && error.error === 'NO_PAYMENT_PROVIDER') return refuse('ONLINE_SALE_UNAVAILABLE', 'Le paiement en ligne n’est pas disponible pour le moment.', 409);
      return refuse('PAYMENT_PROVIDER_ERROR', 'Le paiement n’a pas pu être préparé, réessayer.', 502);
    }
    orders.setLink(created.ref, link.linkId);
    return { ok: true, data: { payUrl: link.url, heldUntil: heldUntil.toISOString(), dueCents: composed.dueCents } };
  }

  // ── the bank's word ───────────────────────────────────────────────────────────────────────────────────────────────────

  const nameOf = (order) => `${order.firstName} ${order.lastName}`.trim();

  /** The money the plugin keeps nothing for: the core flags it « à rembourser » on its link, and the operator is told. */
  function unhonoured(order, reason) {
    orders.setState(order.ref, 'refund_owed', reason);
    offer.release(holdRefOf(order));
    if (order.promoCode) promoCodes.release(promoRefOf(order), 'refund-owed');
    const resource = resourceOf(order.resourceId);
    notify(refundNotice({
      resourceName: resource ? resource.name : 'Séance', date: order.date, start: order.startTime, end: order.endTime, name: nameOf(order), amountCents: order.dueCents, reason,
    }));
    return sdk.coreModule('basketRefundOutcome').notHonoured(reason);
  }

  const MAIL_LABEL = 'Confirmation de séance';
  const MAIL_KIND = 'session-booking';
  /** The booked use of a gift voucher that made this booking, when the voucher plugin has its table here. */
  function voucherUseOf(bookingId) {
    try {
      return db.prepare("SELECT id FROM gift_voucher_uses WHERE bookingId = ? AND state = 'booked' ORDER BY id DESC").get(Number(bookingId)) || null;
    } catch {
      return null;
    }
  }
  /** The resource's name in the mail's language: the catalogue's English name where it has one, else the French (rule 19). */
  function resourceNameIn(order, lang) {
    const resource = resourceOf(order.resourceId);
    if (!resource) return lang === 'en' ? 'Session' : 'Séance';
    return lang === 'en' ? names('en').resourceName(resource.id, resource.name) : resource.name;
  }

  const termsVersionOf = (order) => {
    const row = order.termsVersionId ? db.prepare('SELECT version FROM read_terms_versions WHERE id = ?').get(order.termsVersionId) : null;
    return row ? row.version : null;
  };

  /** specs/guest-app/guest-app-bath-session-access.md rule 3 — the link of « Mon bain »: set while the app is on for the booking's resource, empty (and the sentence left out) otherwise. */
  function appFacts(bookingId) {
    const url = bookingId ? appUrlOf(bookingId) : '';
    return { vars: { sessionAppUrl: url }, flags: { hasSessionApp: url.length > 0 } };
  }

  /** What the confirmation says, in the order's language: the resource and the recap lines of the page's language where the catalogue has one (rule 19), else the French. */
  function mailFacts(order, view, lang = order.language === 'en' ? 'en' : 'fr') {
    const resource = resourceOf(order.resourceId);
    const english = lang === 'en' ? names('en') : null;
    const said = english ? texts.localize({ ...view, resourceId: order.resourceId }, 'en', english) : view;
    const app = appFacts(order.bookingId);
    const facts = {
      lang,
      ...sessionFacts({
        lang,
        money,
        companyName: companyName(),
        address: address(),
        resourceName: resourceNameIn(order, lang),
        date: order.date,
        start: order.startTime,
        end: order.endTime,
        people: order.people,
        parts: said.parts,
        extras: said.extras,
        dueCents: order.dueCents,
        resource,
        db,
        names: english,
        firstName: order.firstName,
        termsVersion: termsVersionOf(order),
      }),
    };
    return { ...facts, vars: { ...facts.vars, ...app.vars }, flags: { ...facts.flags, ...app.flags } };
  }

  /** The slot as the booking stands now (« Prolonger », a move on the fiche, a changed party) over the order's, frozen when it was booked: the mail and its invitation say the live one (rule 9 of outside-stay-email-log). */
  function live(order) {
    const session = order.bookingId ? offer.sessionOf(order.bookingId) : null;
    return session ? { ...order, date: session.date, startTime: session.start, endTime: session.end, people: session.people } : order;
  }

  /**
   * Sends the confirmation of a booked order through the stored template and records it (the core writes the history row, the fiche line); the calendar invitation travels with it, on the first send
   * and on « Renvoyer », with the same `uid` so the calendar updates the event instead of duplicating it (rules 8-9 of specs/emails/session-confirmation-warm-and-calendar.md). → what `sendTemplate` answers.
   */
  async function deliverConfirmation(stored, view, { to = stored.email } = {}) {
    const order = live(stored);
    // Sale-invoice-billing-address rule 11 — the invoice travels with the confirmation when it exists now, has not reached the customer yet and the mail goes to the customer's own address; a failure to read it never holds the confirmation back.
    const toCustomer = String(to || '').trim().toLowerCase() === String(order.email || '').trim().toLowerCase();
    const invoice = order.bookingId && toCustomer ? await invoiceFile(order.bookingId).catch((error) => {
      console.warn(`[hourly-resources] session ${order.ref} confirmed without its invoice: ${error && error.message}`);
      return null;
    }) : null;
    const sent = await sendTemplate({
      stableKey: 'session_booking_confirmation',
      to,
      lang: order.language === 'en' ? 'en' : 'fr',
      vars: (usedLang) => mailFacts(order, view, usedLang),
      invitation: (usedLang) => ({
        uid: `session-${order.ref}`,
        date: order.date,
        start: order.startTime,
        end: order.endTime,
        attendee: { name: nameOf(order), email: to },
        summaryName: resourceNameIn(order, usedLang),
      }),
      ...(invoice ? { attachments: [{ filename: invoice.fileName, content: Buffer.from(invoice.bytes), contentType: 'application/pdf' }] } : {}),
      key: `${MAIL_KIND}:${order.ref}`,
      record: {
        kind: MAIL_KIND,
        label: MAIL_LABEL,
        mailKey: `${MAIL_KIND}:${order.ref}`,
        saleId: order.saleId,
        ficheUrl: order.bookingId ? `/passages/${Number(order.bookingId)}` : null,
        clientLabel: nameOf(order),
        placeLabel: `Passage du ${frDate(order.date)}`,
      },
    });
    if (invoice && !(sent && sent.skipped)) invoiceMailed(order.bookingId);
    return sent;
  }

  const APP_LINK_KIND = 'guest-app-link';
  const APP_LINK_LABEL = 'Lien de l’application';

  /**
   * specs/guest-app/guest-app-link-email.md rules 1-2, 4, 7 — « Envoyer par e-mail » of the « Mon bain » QR: the template `guest_app_link` with the session's own link,
   * in the client's language, recorded in the outside-stay mail log (« Renvoyer » sends it again, with the link as it stands). → what `sendTemplate` answers.
   */
  async function sendAppLink({ bookingId, to }) {
    const booking = offer.sessionOf(bookingId);
    if (!booking) throw refusedByOwner('La séance n’existe plus.');
    const url = appFacts(Number(bookingId)).vars.sessionAppUrl;
    if (!url) throw refusedByOwner('Cette séance n’a pas de lien d’application.');
    const row = db.prepare('SELECT saleRef FROM resource_bookings WHERE id = ?').get(Number(bookingId));
    const saleId = row && /^standalone:(\d+)$/.test(String(row.saleRef || '')) ? Number(String(row.saleRef).split(':')[1]) : null;
    return sendTemplate({
      stableKey: 'guest_app_link',
      to,
      lang: booking.language,
      onEnglishMissing: 'refuse',
      vars: (usedLang) => ({ vars: { clientFirstName: booking.firstName, companyName: companyName(), appUrl: url, appOccasion: sdk.coreModule('guestAppLinkMail').sessionOccasion(booking.date, booking.start, booking.end, usedLang) } }),
      key: `${APP_LINK_KIND}:${Number(bookingId)}`,
      record: {
        kind: APP_LINK_KIND,
        label: APP_LINK_LABEL,
        mailKey: `${APP_LINK_KIND}:${Number(bookingId)}`,
        saleId,
        ficheUrl: `/passages/${Number(bookingId)}`,
        clientLabel: booking.firstName,
        placeLabel: `Passage du ${frDate(booking.date)}`,
      },
    });
  }

  /** « Renvoyer » of the history: the link mail again, to the same address, with the link as it stands. */
  async function resendAppLink({ mailKey, to }) {
    const bookingId = Number(String(mailKey || '').replace(`${APP_LINK_KIND}:`, ''));
    const done = await sendAppLink({ bookingId, to }).catch((error) => {
      throw error && error.code === 'ENGLISH_VERSION_MISSING' ? refusedByOwner('La version anglaise du modèle de l’e-mail est manquante.') : error;
    });
    if (done && done.skipped === 'disabled') throw refusedByOwner('Le modèle de l’e-mail est désactivé.');
  }

  /** Rule 13 of the outside-stay e-mail spec — no retry follows, so the failure itself is told to the operator. */
  const sendConfirmation = (order, view) => {
    // Rule 12 — the confirmation waits at most `invoiceWaitMs` for the invoice of the session just paid.
    Promise.resolve().then(() => sdk.coreModule('invoiceMail').waitForFile(order.bookingId ? invoiceIssuing(order.bookingId) : null, () => invoiceFile(order.bookingId), invoiceWaitMs, invoiceEveryMs)).then(() => deliverConfirmation(order, view)).catch(() => {
      notify(mailFailedNotice({ label: MAIL_LABEL, name: nameOf(order), date: order.date }));
    });
  };

  const refusedByOwner = (message) => Object.assign(new Error(message), { refused: true });

  /** « Renvoyer » (rule 9): the order as it stands, in its language. Refused when the session no longer exists, or the template is switched off. */
  async function resendConfirmation({ mailKey, to }) {
    const ref = String(mailKey || '').replace(`${MAIL_KIND}:`, '');
    // A team-made booking logged `session-booking:booking-<id>` before the link mail existed: it goes out again as the link mail, which carries the session's date and hours (rule 7).
    const legacy = /^booking-(\d+)$/.exec(ref);
    if (legacy) return resendAppLink({ mailKey: `${APP_LINK_KIND}:${legacy[1]}`, to });
    const order = /^[0-9a-f]{32}$/.test(ref) ? orders.find(ref) : null;
    if (!order || order.state !== 'booked') throw refusedByOwner('La commande n’existe plus.');
    const sale = order.saleId ? db.prepare('SELECT cancelledAt FROM standalone_sales WHERE id = ?').get(order.saleId) : null;
    if (!sale || sale.cancelledAt) throw refusedByOwner('La séance est annulée.');
    const done = await deliverConfirmation(order, JSON.parse(order.recap || '{}'), { to });
    if (done && done.skipped === 'disabled') throw refusedByOwner('Le modèle de l’e-mail est désactivé.');
  }

  // ── the cancellation notice (specs/emails/stay-confirmation-calendar-invitation.md rules 9-11) ────────────────────────────────────────────

  const CANCEL_KIND = 'session-cancellation';
  const CANCEL_LABEL = 'Annulation de séance';
  const VOUCHER_CANCEL_KIND = 'voucher-use-cancellation';

  /** What the cancellation says — the day, the hours, the resource — in the language the mail leaves in. Nothing is a sentence: the stored template `session_cancellation_notice` owns the words. */
  function cancellationFacts(order, lang) {
    const warm = sdk.coreModule('sessionMailFacts').sessionMailFacts({
      lang, resourceName: resourceNameIn(order, lang), date: order.date, start: order.startTime, end: order.endTime, firstName: order.firstName,
    });
    return { vars: warm.vars, flags: warm.flags };
  }

  /** The notice of a session of the website, with the cancellation of its calendar event (same `uid` as its confirmation). → what `sendTemplate` answers. */
  function deliverCancellation(order, { to = order.email } = {}) {
    const mailKey = `${CANCEL_KIND}:${order.ref}`;
    return sendTemplate({
      stableKey: 'session_cancellation_notice',
      to,
      lang: order.language === 'en' ? 'en' : 'fr',
      vars: (usedLang) => cancellationFacts(order, usedLang),
      invitation: (usedLang) => ({
        uid: `session-${order.ref}`,
        date: order.date,
        start: order.startTime,
        end: order.endTime,
        attendee: { name: nameOf(order), email: to },
        summaryName: resourceNameIn(order, usedLang),
        cancel: true,
        confirmationMailKey: `${MAIL_KIND}:${order.ref}`,
      }),
      key: mailKey,
      record: {
        kind: CANCEL_KIND,
        label: CANCEL_LABEL,
        mailKey,
        saleId: order.saleId,
        clientLabel: nameOf(order),
        placeLabel: `Passage du ${frDate(order.date)}`,
      },
    });
  }

  /**
   * Rule 13 — a team-made session (no order, no voucher use) whose old confirmation button (removed with the link mail) sent a calendar invitation, recorded on the booking (`invitationSentAt`, copied by migration from the `session-booking:booking-<id>` log rows, which the retention purge deletes):
   * the notice cancels that event (uid `session-booking-<id>`). The slot is read now, before the deletion.
   */
  function teamMadeCancellationOf(slot, bookingId) {
    const to = String(slot.clientEmail || '').trim();
    const row = db.prepare('SELECT saleRef, resourceId, invitationSentAt FROM resource_bookings WHERE id = ?').get(Number(bookingId));
    if (!to || !row || !row.invitationSentAt) return null;
    const saleId = row && /^standalone:(\d+)$/.test(String(row.saleRef || '')) ? Number(String(row.saleRef).split(':')[1]) : null;
    const snapshot = {
      ref: `booking-${Number(bookingId)}`, resourceId: slot.resourceId, saleId, firstName: slot.firstName, lastName: '', language: slot.language, date: slot.date, startTime: slot.start, endTime: slot.end,
    };
    return { to, send: () => deliverCancellation(snapshot, { to }) };
  }

  /**
   * Rules 10-11 — what the delete confirmation of a session fiche may offer: the notice, when the session is a booked website order or a booked gift voucher use (their confirmations are the
   * automatic ones) and the client has an address. The mail history is never read: its stay-less rows are purged 30 days after they were sent, whatever the session date (emails-e1). → `{ to, send() }` | null. The facts are read NOW, before the booking is deleted; `send()` runs after and answers what `sendTemplate` answers
   * (or throws, the core having recorded the failure).
   */
  function cancellationOf(bookingId) {
    const slot = offer.sessionOf(bookingId);
    if (!slot) return null;
    const row = db.prepare("SELECT ref FROM resource_session_orders WHERE bookingId = ? AND state = 'booked' ORDER BY id DESC").get(Number(bookingId));
    const order = row ? orders.find(row.ref) : null;
    if (order) {
      const to = String(order.email || '').trim();
      if (!to) return null;
      const snapshot = live(order);
      // « Renvoyer » reads the order once the booking is gone: the slot the notice cancels is written on it first.
      const send = () => {
        db.prepare('UPDATE resource_session_orders SET date = ?, startTime = ?, endTime = ?, people = ? WHERE ref = ?')
          .run(snapshot.date, snapshot.startTime, snapshot.endTime, snapshot.people, order.ref);
        return deliverCancellation(snapshot, { to });
      };
      return { to, send };
    }
    const use = voucherUseOf(bookingId);
    if (!use) return teamMadeCancellationOf(slot, bookingId);
    // A use whose plugin owner is not live, or whose client has no address, falls back to the booking's own invitation fact (rule 13, same uid).
    const owner = resendOwnerOf(VOUCHER_CANCEL_KIND);
    if (!owner) return teamMadeCancellationOf(slot, bookingId);
    const stored = db.prepare('SELECT email FROM gift_voucher_uses WHERE id = ?').get(use.id);
    const to = String((stored && stored.email) || '').trim();
    if (!to) return teamMadeCancellationOf(slot, bookingId);
    const when = { date: slot.date, startTime: slot.start, endTime: slot.end, people: slot.people };
    return { to, send: () => owner({ mailKey: `gift-voucher-use-cancellation:${use.id}`, to, slot: when }) };
  }

  /** « Renvoyer » of a cancellation (rule 9): the session as its order recorded it — the booking itself is gone. */
  async function resendCancellation({ mailKey, to }) {
    const ref = String(mailKey || '').replace(`${CANCEL_KIND}:`, '');
    const order = /^[0-9a-f]{32}$/.test(ref) ? orders.find(ref) : null;
    if (!order) throw refusedByOwner('La commande n’existe plus.');
    const done = await deliverCancellation(order, { to });
    if (done && done.skipped === 'disabled') throw refusedByOwner('Le modèle de l’e-mail est désactivé.');
  }

  // The window an order was priced with (rule 8); an order made before the column has none: the resource's own then prices it, as it always did.
  const windowOfOrderRow = (order) => {
    try { return order.weekendWindow ? JSON.parse(order.weekendWindow) : null; } catch { return null; }
  };

  /**
   * Books the session of `order` from its composition, inside the caller's transaction (specs/site/promo-codes.md rule 14: a free session is booked the moment it is ordered, a paid one when the bank
   * says so). The sale carries the order's discount on its lines; the order's use is confirmed with the booking. Throws `{ refusal }` when the slot or the price no longer stands.
   * → `announce()` for the caller to run once its outermost transaction has committed.
   */
  function bookOrder(order, composed, { tenders, stillHeld, linkId = null }) {
    const booked = offer.bookOutside({
      resourceId: order.resourceId,
      date: order.date,
      start: order.startTime,
      end: order.endTime,
      customer: {
        name: nameOf(order), firstName: order.firstName, lastName: order.lastName, email: order.email, phone: order.phone, language: order.language,
      },
      people: order.people,
      fulfilments: composed.fulfilments,
      lines: composed.lines,
      tenders: tenders.map((tender) => ({ ...tender, source: tender.source || `payment-link:${linkId}` })),
      holdRef: stillHeld ? holdRefOf(order) : null,
      channel: 'site',
      customerChannel: true,
      terms: order.termsVersionId ? { versionId: order.termsVersionId, ip: order.ip, userAgent: order.userAgent } : null,
      billing: order.billing ? JSON.parse(order.billing) : null,
      acceptedTotalCents: composed.totalCents,
      ...(composed.discount ? { discount: { cents: composed.discount.cents, label: composed.discount.label } } : {}),
      weekendWindow: composed.weekendWindow,
      actor: 'public',
      atPayment: true,
      now: now(),
    });
    if (!booked.ok) throw Object.assign(new Error(booked.code), { refusal: booked });
    orders.setBooked(order.ref, { bookingId: booked.bookingId, saleId: booked.saleId });
    if (order.promoCode) {
      promoCodes.confirm(promoRefOf(order), {
        label: `Séance du ${frDate(order.date)}`, clientName: nameOf(order), path: `/passages/${booked.bookingId}`,
      }, { kind: PROMO_KIND, code: order.promoCode, discountCents: Number(order.discountCents) || 0 });
    }
    return booked.announce || null;
  }

  /** The payment arrived — on time or late. Books the session in one transaction, or says the money is owed back (rule 13). */
  function paid({ ref, linkId, amountCents }) {
    const order = orders.find(ref);
    if (!order) return sdk.coreModule('basketRefundOutcome').notHonoured('séance introuvable');
    if (order.state === 'booked') return { effect: 'session-already-booked' };
    if (Number(amountCents) !== order.dueCents) return unhonoured(order, 'montant payé différent du prix de la séance');
    const stillHeld = order.state === 'held';
    const gross = compose({
      resourceId: order.resourceId, start: `${order.date}T${order.startTime}`, minutes: order.minutes, people: order.people, addOns: JSON.parse(order.addOns || '[]'),
    }, { checkSlot: false, weekendWindow: windowOfOrderRow(order), holdRef: stillHeld ? holdRefOf(order) : null });
    if (!gross.ok) return unhonoured(order, gross.message);
    // Promo codes rule 6 — the discount the order was made with is re-applied from the order, the code's window never judged again.
    const composed = order.promoCode && Number(order.discountCents) > 0
      ? withDiscount(gross, { code: order.promoCode, label: `Code ${order.promoCode}`, cents: order.discountCents })
      : gross;
    if (composed.dueCents !== order.dueCents) return unhonoured(order, 'prix modifié depuis la commande');
    let announce;
    try {
      announce = transaction(() => bookOrder(order, composed, { tenders: [{ method: 'card', amountCents: order.dueCents }], stillHeld, linkId }));
    } catch (error) {
      if (!error || !error.refusal) {
        const failure = unhonoured(order, 'réservation impossible');
        console.error('[hourly-resources] a paid session could not be booked:', error && error.message);
        return failure;
      }
      return unhonoured(order, error.refusal.code === 'SLOT_TAKEN' ? 'créneau pris entre-temps' : error.refusal.message);
    }
    // The operator is told once the booking is committed, never from inside the transaction.
    if (announce) announce();
    sendConfirmation(orders.find(order.ref), composed.view);
    return { effect: 'session-booked' };
  }

  async function status(ref) {
    let order = typeof ref === 'string' && /^[0-9a-f]{32}$/.test(ref) ? orders.find(ref) : null;
    if (!order) return refuse('ORDER_NOT_FOUND', 'Réservation introuvable.', 404);
    // The visitor waits on the return page: the open link is read now rather than at the next poll, and a paid one books the session on the spot.
    if (order.state === 'held' && order.linkId && payments.refreshLink) {
      await payments.refreshLink(order.linkId).catch(() => {});
      order = orders.find(ref);
    }
    const resource = resourceOf(order.resourceId);
    return {
      ok: true,
      data: {
        state: { held: 'held', booked: 'booked', lapsed: 'lapsed', refund_owed: 'refundOwed' }[order.state],
        resourceId: order.resourceId,
        resourceName: resource ? resource.name : '',
        date: order.date,
        start: order.startTime,
        end: order.endTime,
        people: order.people,
        recap: JSON.parse(order.recap || '{}'),
      },
    };
  }

  /**
   * Payment-failure-fallback rules 13-14 — the visitor whose payment lapsed asks the owner to follow up: the slot is not held, nothing is booked. The ref (unguessable, like the status read's) is the capability;
   * once per order, the owner is told and the visitor mailed. A mail that fails never undoes the request.
   */
  async function request(ref) {
    const order = typeof ref === 'string' && /^[0-9a-f]{32}$/.test(ref) ? orders.find(ref) : null;
    if (!order) return refuse('ORDER_NOT_FOUND', 'Réservation introuvable.', 404);
    if (order.state !== 'lapsed') return refuse('NOT_LAPSED', 'Le paiement n’est pas en échec : aucune demande à envoyer.', 409);
    if (!orders.markRequested(order.ref)) return { ok: true, data: { requested: true } };
    const resource = resourceOf(order.resourceId);
    const recap = JSON.parse(order.recap || '{}');
    notify(requestNotice({
      resourceName: resource ? resource.name : 'Séance',
      date: order.date,
      start: order.startTime,
      end: order.endTime,
      customer: { name: nameOf(order), email: order.email, phone: order.phone },
      people: order.people,
      extras: (recap.extras || []).map((line) => line.label),
      amountCents: order.dueCents,
    }));
    await sendTemplate({
      stableKey: 'session_payment_request',
      to: order.email,
      lang: order.language === 'en' ? 'en' : 'fr',
      vars: (usedLang) => mailFacts(order, recap, usedLang),
      key: `session-request:${order.ref}`,
      record: {
        kind: 'session-request', label: 'Demande de séance', mailKey: `session-request:${order.ref}`, automatic: true, clientLabel: nameOf(order), placeLabel: `Passage du ${frDate(order.date)}`,
      },
    }).catch(() => {});
    return { ok: true, data: { requested: true } };
  }

  /** The job: every order whose 15 minutes ended unpaid gives its slot back. → how many. */
  function lapseDue() {
    const due = orders.dueLapsed(now());
    due.forEach((order) => lapse(order, 'lapsed'));
    return due.length;
  }

  return {
    resources, slots, quote, confirm, paid, status, request, lapseDue, resendConfirmation, sendAppLink, resendAppLink, cancellationOf, resendCancellation,
  };
}

module.exports = { createPublicSessionService };
