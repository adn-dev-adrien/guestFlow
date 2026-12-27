/**
 * The recipient's use of a composed voucher on « Mon bain » (specs/gift-vouchers/gift-voucher-campaigns.md rules 12-15, 23-32, 44-45, 51): what the voucher holds, the free slots tagged by what they
 * cost the recipient, the recap of a choice, and the confirmation — which books at once when nothing is due, and otherwise holds the slot and the voucher for 15 minutes while the
 * remainder is paid.
 *
 *   open({ code, visitor })                           → the contents, the names, the validity, the add-ons and extra time on offer, each step
 *                                                       priced like the offer prices it (rule 64), the horizon (rule 24)
 *   slots({ code, from, to, extraMinutes?, visitor }) → `{ days: [{ date, slots: [{ start, end, tag: 'in' | 'supplement' | 'drink' | 'twoHoursDrink' | 'twoHours', supplementCents, supplementLabel, dueCents, evening }] }] }` (rules 25, 14-17 of the week-weekend spec; `dueCents` is what the start costs above the voucher, extra time included, and `evening` whether
 *                                                       part of it is in the evening band: specs/site/site-outside-resource-booking.md rule 10)
 *   quote({ code, start, extraMinutes?, addOns?, visitor }) → the recap: start, end (the doubled one when the offered hour applies), included, supplement, gifts, extras (and `extrasCents`, their sum, and `extraTimePrices`, the extra-time steps priced at that start, rule 64), what is still due, the VAT (rules 26-27)
 *   confirm({ code, start, extraMinutes?, addOns?, email, phone, firstName?, lastName?, name?, people?, termsVersionId, billing?, visitor, returnUrl? }) → `{ booked: true }` | `{ payUrl, heldUntil }` (rules 28-29)
 *   paid({ ref, linkId, amountCents })                the bank confirmed the remainder: book exactly the composition that was confirmed (the offered hour decided then, rule 17) and settle in one transaction, or say the money is owed back (rule 29)
 *   lapseDue()                                        the job: 15 minutes ended unpaid, the slot and the voucher are free again
 *   lapseVoucher(voucherId)                           a voucher was cancelled: its pending uses end with it
 *   traceUnused({ ref, label, valueCents })           the arrival SAS marked an element « non pris »: the unused value is traced (rule 15)
 *
 * Nothing is booked, held or created before the bank confirms the payment — except the slot hold and the voucher hold of a remainder being paid, which lapse by themselves. Every price is the
 * engine's (through the booking offer of the resource's plugin and the core's sale quote); the recipient's browser computes nothing. The one place that books is the resource plugin's
 * `bookOutside`, which writes the booking, the sale, the tenders and the history in one transaction; this service wraps it with the voucher's own movements in the same transaction.
 */

const sdk = require('../sdk');
const { isValidEmailAddress } = sdk.coreModule('emailAddress');
const { readBilling } = sdk.coreModule('billingAddress');
const rules = require('./voucherRules');
const campaignRules = require('./campaignRules');
const { useFacts } = require('./useFacts');
const texts = require('./publicTextsEn');
const { createExtrasPricing } = require('./extrasPricing');
const { refundNotice, mailFailedNotice } = require('./voucherNotices');
const { peopleText } = require('./contentsText');

const { EXTRA_PERSON_LABEL } = rules;
const HOLD_MINUTES = 15;
const MAX_SPAN_DAYS = 62;
const PHONE = /^[0-9+().\s-]{6,30}$/;
const MAX_PEOPLE = 100;
const START = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const BAND_WORDS = Object.freeze({ day: 'journée', evening: 'soirée' });
// Rule 15 of the week-weekend spec — the line a supplement is named by, from what the slot costs above the voucher.
const SUPPLEMENT_LABELS = Object.freeze({
  evening: 'Supplément soirée', weekend: 'Supplément week-end', eveningWeekend: 'Supplément soirée week-end', slot: 'Supplément créneau',
});
const GAP_LABEL = 'Écart de créneau';
const OFFERED_HOUR_LABEL = 'Heure offerte';

const refuse = (code, message, status = 400, extra = {}) => ({
  ok: false, status, code, message, ...extra,
});

/** `14 février 2027` — a Paris-neutral ISO day as the French write it. */
const longDate = (iso) => new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
}).format(new Date(`${iso}T12:00:00Z`));

const asInt = (v) => (typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v);
const clockOf = (start) => start.slice(11, 16);

function createUseService({
  db, vouchers, campaigns, redemption, uses, unused, catalogue, engine, resources, terms, payments, sendTemplate, address, companyName, durationText,
  basketSource, prepaidSource, prepaidLabel, notify = () => {}, saleCancelled = () => false, now = () => new Date(), transaction, drinkRef = () => '',
  names = (lang) => require('../sdk').coreModule('translationResolver').forLang(lang), money = (cents) => require('../sdk').coreModule('emailMoney').emailAmount(cents / 100, 'en'),
}) {
  const hook = () => resources();
  const extrasPricing = createExtrasPricing({ engine, catalogue });

  // ── the voucher ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Rule 32 — a voucher expired or used says its date. */
  function explained(failure) {
    if (failure.code === 'VOUCHER_EXPIRED') return { ...failure, message: `Ce bon a expiré le ${rules.formatFrDate(failure.expiresOn)}.` };
    const booked = failure.code === 'VOUCHER_EXHAUSTED' && failure.voucherId ? uses.bookedOf(failure.voucherId) : null;
    if (booked) return { ...failure, message: `Ce bon a déjà été utilisé le ${rules.formatFrDate(rules.parisDate(new Date(booked.settledAt)))}.` };
    return failure;
  }

  /** The voucher a code opens, judged with the per-visitor limits; a lodging voucher is told what it is for. → `{ ok, voucher, contents }` | a refusal. */
  function voucherOf(input, visitor, { lodgingOk = false } = {}) {
    const code = input && typeof input.code === 'string' ? input.code : '';
    const judged = redemption.judgeCode({ code }, visitor, { forUse: true });
    if (!judged.ok) return explained(judged);
    const contents = rules.contentsOf(judged.voucher);
    if (contents.kind === 'lodging') {
      return lodgingOk
        ? { ok: true, voucher: judged.voucher, contents }
        : refuse('VOUCHER_WRONG_KIND', 'Ce bon est valable pour un séjour dans nos logements, pas pour une séance.', 409);
    }
    return { ok: true, voucher: judged.voucher, contents };
  }

  const elementOf = (contents) => catalogue.element(`resource:${contents.resource.id}`);
  const periodOf = (contents) => contents.resource.period || 'week';
  // Rule 9 of specs/resources/hourly-weekend-window.md — the weekend window the voucher was sold with (none: a voucher of before, read with the resource's own).
  const windowOf = (contents) => contents.resource.weekendWindow || null;

  /**
   * Rule 8 of specs/options/option-day-evening-prices.md — the options a voucher holds are valued at the voucher's own band and period, and at use at the slot's: both enter the one comparison
   * of rules 15-17 (the session's quote). null when no option of the voucher is priced by moment (the comparison is then the session's alone, as it always was).
   * `centsAt` is memoised per call: four moments exist.
   */
  function optionsComparison(contents, slot, centsAt) {
    const held = [...contents.options, ...contents.addOns];
    if (!held.length || !slot) return null;
    const { resource } = contents;
    const period = periodOf(contents);
    const reference = centsAt(resource.band, period);
    const here = centsAt(slot.band, slot.period);
    if (reference === null || here === null) return null;
    const bandUp = slot.band === 'evening' && resource.band === 'day' && centsAt('evening', slot.period) > centsAt('day', slot.period);
    const periodUp = slot.period === 'weekend' && period === 'week' && centsAt(slot.band, 'weekend') > centsAt(slot.band, 'week');
    if (reference === here && !bandUp && !periodUp) return null;
    return { referenceCents: reference, slotCents: here, bandUp, periodUp };
  }

  function optionCentsFn(contents, confirmed) {
    const held = [...contents.options, ...contents.addOns];
    const memo = new Map();
    return (band, period) => {
      const key = `${band}:${period}`;
      if (!memo.has(key)) {
        const answer = held.length ? engine.quote({ lines: held.map((o) => ({ articleRef: o.articleRef, quantity: o.qty, moment: { band, period }, ...(confirmed ? { confirmed: true } : {}) })) }) : null;
        const ok = answer && answer.status === 200 && !answer.refusals.length && answer.document.lines.length === held.length;
        memo.set(key, ok ? answer.document.lines.reduce((sum, line) => sum + (Number(line.totalCents) || 0), 0) : null);
      }
      return memo.get(key);
    };
  }

  /** The booking offer's quote of a slot, with the voucher's options joined to the comparison (`answer.options` says whether they were). */
  function offerQuote(contents, args, centsAt) {
    const answer = hook().quote(args);
    if (!answer.ok) return answer;
    const options = optionsComparison(contents, answer.session.slot, centsAt);
    if (!options) return answer;
    const joined = hook().quote({ ...args, options });
    return joined.ok ? { ...joined, options } : answer;
  }

  /** Rule 16 — the catalogue option a cheaper slot gives away, or null when none is set (or the catalogue no longer sells it): the gap is then only traced. */
  function giftDrink() {
    const ref = drinkRef();
    const element = ref ? catalogue.element(ref) : null;
    return element && element.sellable !== false ? { articleRef: ref, label: element.label } : null;
  }
  const modeOf = (contents) => {
    const element = elementOf(contents);
    return element ? element.modes.find((m) => m.band === contents.resource.band) : null;
  };

  /** What a voucher holds, the way the page lists it under « Votre bon comprend » (rule 24). */
  function contentLines(contents) {
    const { resource } = contents;
    const mode = modeOf(contents);
    const hours = mode ? ` · de ${mode.from} à ${mode.to}` : '';
    const given = resource.extraMinutes > 0 ? ` + ${durationText(resource.extraMinutes)} de temps supplémentaire` : '';
    return [
      {
        kind: 'session', articleRef: `resource:${resource.id}`, label: resource.name, detail: `${durationText(resource.includedMinutes)} en ${BAND_WORDS[resource.band]}${rules.periodSuffix(resource)}${given}${hours}`, qty: 1,
        ...(Number(contents.people) > 0 ? { people: Number(contents.people), peopleText: peopleText(Number(contents.people)) } : {}),
      },
      ...contents.options.map((o) => ({
        kind: 'option', articleRef: o.articleRef, label: o.label, detail: null, qty: o.qty,
      })),
      ...contents.addOns.map((o) => ({
        kind: 'addOn', articleRef: o.articleRef, label: o.label, detail: null, qty: o.qty,
      })),
    ];
  }

  /** The add-ons of the campaign the recipient may still add: those the voucher does not hold already — whatever the engine can price (a price change is judged by the quote itself). */
  function offeredAddOnRefs(voucher, contents) {
    const campaign = voucher.campaignId ? campaigns.find(voucher.campaignId) : null;
    const held = new Set([...contents.options, ...contents.addOns].map((o) => o.articleRef));
    return (campaign ? campaign.addOns : []).filter((ref) => !held.has(ref));
  }

  /** Rule 64 — what « Mon bain » shows under « Ajouter au bon »: the offered add-ons with their price tables, built on the opening call only. */
  const offeredAddOns = (voucher, contents) => extrasPricing.priced(offeredAddOnRefs(voucher, contents)
    .map((articleRef) => ({ articleRef, label: (catalogue.element(articleRef) || {}).label || articleRef, maxQty: campaignRules.MAX_QTY })));

  /** The offered add-ons and their groups, in the list's order (specs/site/site-outside-resource-booking.md rule 46). */
  const addOnsWithGroups = (addOns) => ({ addOns, addOnGroups: sdk.coreModule('addOnPricing').groupsOf(addOns) });

  /** What a session of the resource may ask — the step, the longest, the party — as the booking offer says it; the page asks nothing of the resource beyond this and the voucher. */
  function limitsOf(resourceId) {
    const limits = hook() && hook().limits({ resourceId });
    return limits && limits.ok ? { stepMinutes: limits.stepMinutes, maxMinutes: limits.maxMinutes, maxPeople: limits.maxPeople } : {};
  }

  const minutesOfClock = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

  /**
   * Rules 27, 63 — the extra time a recipient may add (any step the resource's slot duration allows, whatever the campaign offered, and on a one-shot voucher too), each step priced
   * like the offer prices it: the voucher's band, its ranks continuing after the minutes it covers. The steps run up to the longest the band could ever hold; the slot's close
   * time is judged by the server at each slot, so no maximum is stated here. A step the dateless pricing cannot price (past the band's end) is listed with `cents: null`: the
   * slot's own quote prices it (`extraTimePrices`).
   */
  function offeredExtraTime(contents, mode) {
    if (!mode) return null;
    const closes = Math.max(...elementOf(contents).modes.map((m) => minutesOfClock(m.to)));
    const longest = closes - minutesOfClock(mode.from) - contents.resource.minutes;
    return {
      stepMinutes: mode.slotMinutes,
      prices: extrasPricing.extraTime({
        resourceId: contents.resource.id,
        band: contents.resource.band,
        rankOffsetMinutes: contents.resource.minutes,
        stepMinutes: mode.slotMinutes,
        maxMinutes: longest,
        keepUnpriced: true,
        period: periodOf(contents),
      }),
    };
  }

  /**
   * Rule 64 — the price of each extra-time step at the chosen start, through the very path the recap's extra line takes (the booking offer's quote, then the engine), so the figure
   * of the fold equals the line of the recap for the same minutes. Steps run until the slot no longer holds the longer session (the close time, the next booking) or the engine
   * cannot price one.
   */
  function extraTimePricesAt(contents, date, time, stepMinutes, holdRef = null) {
    const { resource } = contents;
    const prices = [];
    for (let minutes = stepMinutes; ; minutes += stepMinutes) {
      const free = hook().freeSlots({
        resourceId: resource.id, from: date, to: date, minutes: resource.minutes + minutes, excludeHoldRef: holdRef, customerChannel: true, now: now(),
      });
      if (!free.days.some((day) => day.date === date && day.slots.some((slot) => slot.start === time))) break;
      const priced = hook().quote({
        resourceId: resource.id, date, start: time, coveredBand: resource.band, coveredMinutes: resource.minutes, coveredPeriod: periodOf(contents), weekendWindow: windowOf(contents), extraMinutes: minutes, excludeHoldRef: holdRef, customerChannel: true, now: now(),
      });
      if (!priced.ok || !priced.extra) break;
      const answer = engine.quote({ lines: [], fulfilments: [{ ...priced.extra.line, fulfilmentRef: 'use:extra' }] });
      if (answer.status !== 200 || answer.refusals.length || !answer.document.lines.length) break;
      prices.push({ minutes, cents: answer.document.lines[0].totalCents });
    }
    return prices;
  }

  // ── what the page reads first ────────────────────────────────────────────────────────────────────────────────────────

  function open({ code, visitor }) {
    const found = voucherOf({ code }, visitor, { lodgingOk: true });
    if (!found.ok) return found;
    const { voucher, contents } = found;
    if (contents.kind === 'lodging') return { ok: true, data: { kind: 'lodging' } };
    const mode = modeOf(contents);
    const probe = hook() && hook().freeSlots({
      resourceId: contents.resource.id, from: rules.parisDate(now()), to: rules.parisDate(now()), minutes: contents.resource.minutes, customerChannel: true, now: now(),
    });
    const used = uses.bookedOf(voucher.id);
    return {
      ok: true,
      data: {
        kind: 'resource',
        title: contents.title,
        number: voucher.number,
        resource: { id: contents.resource.id, name: contents.resource.name, band: contents.resource.band, minutes: contents.resource.minutes, ...limitsOf(contents.resource.id) },
        contents: contentLines(contents),
        // Rules 15-16 — the party the voucher was sold for pre-sets the page's people and fixes them.
        people: Number(contents.people) > 0 ? Number(contents.people) : null,
        peopleLocked: Number(contents.people) > 0,
        recipientName: voucher.recipientName || '',
        recipientFirstName: voucher.recipientFirstName || '',
        recipientLastName: voucher.recipientLastName || '',
        senderName: voucher.senderName || '',
        message: voucher.message || '',
        expiresOn: voucher.expiresOn,
        usedOn: used ? rules.parisDate(new Date(used.settledAt)) : null,
        ...addOnsWithGroups(offeredAddOns(voucher, contents)),
        extraTime: offeredExtraTime(contents, mode),
        horizonUntil: probe && probe.ok ? probe.horizonUntil : null,
        termsVersionId: (terms.current('resource') || {}).id || null,
        termsVersion: (terms.current('resource') || {}).version || null,
      },
    };
  }

  function slots({
    code, from, to, extraMinutes, visitor,
  }) {
    const found = voucherOf({ code }, visitor);
    if (!found.ok) return found;
    if (!hook()) return refuse('BOOKING_UNAVAILABLE', 'Les réservations en ligne ne sont pas disponibles pour le moment.', 409);
    if (!ISO_DATE.test(String(from)) || !ISO_DATE.test(String(to)) || to < from) return refuse('PERIOD_INVALID', 'Période invalide.');
    if (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > (MAX_SPAN_DAYS - 1) * 86400000) return refuse('PERIOD_TOO_LONG', `Période trop longue : ${MAX_SPAN_DAYS} jours au plus.`);
    const extra = extraMinutes === undefined || extraMinutes === null ? 0 : asInt(extraMinutes);
    if (!Number.isInteger(extra) || extra < 0) return refuse('EXTRA_TIME_INVALID', 'Temps supplémentaire : un nombre entier de minutes est attendu.');
    const { contents } = found;
    const { resource } = contents;
    // The list never hides the slot the recap accepts: the voucher's own hold (a recipient back from the bank page) takes no slot from its own voucher, here as in `quote`.
    const own = uses.heldOf(found.voucher.id)[0];
    const holdRef = own ? own.holdRef : null;
    // Rule 15 — every slot is offered, in every direction: no band filter, each tagged by what it costs against the voucher's reference.
    const free = hook().freeSlots({
      resourceId: resource.id, from, to, minutes: resource.minutes + extra, excludeHoldRef: holdRef, customerChannel: true, now: now(),
    });
    if (!free.ok) return refuse(free.code, free.message, 409);
    if (from > free.horizonUntil) return refuse('BEYOND_HORIZON', `Réservable jusqu’au ${longDate(free.horizonUntil)}.`, 409, { horizonUntil: free.horizonUntil });
    // What a start costs the recipient against the voucher, one quote per date and start (the day's rates, the weekend included).
    const priced = new Map();
    const memo = new Map();
    const centsAt = optionCentsFn(contents, false);
    const priceOf = (date, start) => {
      const key = `${date}T${start}`;
      if (!priced.has(key)) {
        const answer = offerQuote(contents, {
          resourceId: resource.id, date, start, coveredBand: resource.band, coveredMinutes: resource.minutes, coveredPeriod: periodOf(contents), weekendWindow: windowOf(contents), extraMinutes: extra, excludeHoldRef: holdRef, memo, customerChannel: true, now: now(),
        }, centsAt);
        // A start the engine refuses (a band with no price, a slot past closing) is not offered: it is never tagged « in » at 0 €.
        priced.set(key, answer.ok ? tagOf(answer) : null);
      }
      return priced.get(key);
    };
    const tagged = free.days
      .map((day) => ({
        date: day.date,
        slots: day.slots.flatMap((slot) => {
          const tag = priceOf(day.date, slot.start);
          return tag ? [{ ...slot, ...tag }] : [];
        }),
      }))
      .filter((day) => day.slots.length);
    return { ok: true, data: { horizonUntil: free.horizonUntil, days: tagged } };
  }

  /** Rules 15-17 — the tag of a slot from the booking offer's quote: « in », « supplement », « drink » (a cheaper slot), « twoHoursDrink » (an evening-weekend voucher on a day-week slot). */
  function tagOf(answer) {
    const { session } = answer;
    const extraCents = answer.extra ? answer.extra.totalCents : 0;
    const extraInEvening = answer.extra ? answer.extra.line.components.some((part) => part.key.startsWith('band:evening')) : false;
    const base = {
      supplementCents: session.supplementCents,
      supplementLabel: session.supplementCents > 0 ? SUPPLEMENT_LABELS[session.supplementCause] : null,
      dueCents: session.supplementCents + extraCents,
      evening: (session.supplementCents > 0 && session.eveningOverDay) || (extraCents > 0 && extraInEvening),
      // A doubled slot (rule 17) ends later than the slot the page asked for; the end is the one the recap shows.
      end: answer.endTime,
    };
    if (session.supplementCents > 0) return { ...base, tag: 'supplement' };
    const doubled = Boolean(answer.twoHours && answer.twoHours.free);
    const drink = Boolean(giftDrink());
    if (session.leftoverCents > 0 || doubled) {
      if (doubled) return { ...base, tag: drink ? 'twoHoursDrink' : 'twoHours' };
      return { ...base, tag: drink ? 'drink' : 'in' };
    }
    return { ...base, tag: 'in' };
  }

  // ── the recap ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  // `listed: false` is the payment's reading of what was confirmed: the add-ons the recipient chose stay what they were even when the operator has since edited the campaign list; only their shape is judged.
  function addOnsOf(voucher, contents, asked, { listed = true } = {}) {
    if (asked === undefined || asked === null) return { value: [] };
    if (!Array.isArray(asked)) return { problem: refuse('ADDONS_INVALID', 'Options choisies : une liste est attendue.') };
    const offered = new Set(listed ? offeredAddOnRefs(voucher, contents) : (Array.isArray(asked) ? asked.map((entry) => entry && entry.articleRef) : []));
    const value = [];
    for (const entry of asked) {
      const articleRef = entry && entry.articleRef;
      const qty = Number(asInt(entry && entry.qty === undefined ? 1 : entry && entry.qty));
      const label = (catalogue.element(articleRef) || {}).label || articleRef;
      if (typeof articleRef !== 'string' || !articleRef || !offered.has(articleRef)) return { problem: refuse('ADDON_NOT_OFFERED', `Option choisie : « ${label} » n’est pas proposée.`) };
      if (!Number.isInteger(qty) || qty < 1 || qty > campaignRules.MAX_QTY) return { problem: refuse('ADDON_QTY_INVALID', `Option choisie : la quantité de « ${label} » va de 1 à ${campaignRules.MAX_QTY}.`) };
      if (value.some((v) => v.articleRef === articleRef)) return { problem: refuse('ADDON_DUPLICATE', `Option choisie : « ${label} » figure deux fois.`) };
      value.push({ articleRef, label, qty });
    }
    return { value };
  }

  const lineOf = (row) => ({
    articleRef: row.articleKey, label: row.label, detail: row.detail || null, qty: row.quantity, valueCents: row.totalCents, vatRate: row.vatRate,
  });

  /**
   * Rules 15-16, 17 — the party of a use: the voucher's own when it was sold for one (locked: another number is `PEOPLE_LOCKED`), else the one the recipient typed, else the party the price
   * includes (null: no equipment owed).
   */
  function partyOf(contents, asked) {
    const typed = asked === undefined || asked === null || asked === '' ? null : asInt(asked);
    const held = Number(contents.people) > 0 ? Number(contents.people) : null;
    if (typed !== null && !(Number.isInteger(typed) && typed >= 1)) return { problem: refuse('PEOPLE_INVALID', 'Nombre de personnes invalide.', 400, { field: 'people' }) };
    if (held !== null && typed !== null && typed !== held) {
      return { problem: refuse('PEOPLE_LOCKED', `Fixé par le bon : ${held} personne${held > 1 ? 's' : ''}.`, 400, { field: 'people' }) };
    }
    return { value: held !== null ? held : typed, locked: held !== null };
  }

  /**
   * The composition of a choice, priced by the engine: the session at the slot (what the voucher covers, what the evening costs above it), the extra time with its ranks
   * continuing, the options the voucher holds and the add-ons added. `checkSlot: false` is the confirmation of a payment, where the slot is judged by the booking itself.
   * → `{ ok: true, …, covers, fulfilments, lines, dueCents }` | a refusal.
   */
  function compose(voucher, contents, request, { checkSlot = true, holdRef = null, frozenHour = null } = {}) {
    const asked = String(request.start || '');
    const parts = START.exec(asked);
    if (!parts) return refuse('SLOT_INVALID', 'Créneau invalide.');
    const date = parts[1];
    const time = clockOf(asked);
    const extra = request.extraMinutes === undefined || request.extraMinutes === null ? 0 : asInt(request.extraMinutes);
    if (!Number.isInteger(extra) || extra < 0) return refuse('EXTRA_TIME_INVALID', 'Temps supplémentaire : un nombre entier de minutes est attendu.');
    const added = addOnsOf(voucher, contents, request.addOns, { listed: checkSlot });
    if (added.problem) return added.problem;
    if (!hook()) return refuse('BOOKING_UNAVAILABLE', 'Les réservations en ligne ne sont pas disponibles pour le moment.', 409);
    const { resource } = contents;
    const party = partyOf(contents, request.people);
    if (party.problem) return party.problem;
    const priced = offerQuote(contents, {
      resourceId: resource.id, date, start: time, coveredBand: resource.band, coveredMinutes: resource.minutes, coveredPeriod: periodOf(contents), weekendWindow: windowOf(contents), extraMinutes: extra, excludeHoldRef: holdRef, offeredHour: frozenHour, judgeHeat: checkSlot, customerChannel: true, now: now(),
    }, optionCentsFn(contents, !checkSlot));
    if (!priced.ok) return refuse(priced.code, priced.message, 409);
    // Rule 5 — the options of the voucher and the ones added are priced at the slot's moment.
    const slotMoment = priced.session.slot ? { band: priced.session.slot.band, period: priced.session.slot.period } : null;
    const atSlot = (line) => (slotMoment ? { ...line, moment: slotMoment } : line);
    if (checkSlot) {
      const free = hook().freeSlots({
        resourceId: resource.id, from: date, to: date, minutes: resource.minutes + extra, excludeHoldRef: holdRef, customerChannel: true, now: now(),
      });
      if (date > free.horizonUntil) return refuse('BEYOND_HORIZON', `Réservable jusqu’au ${longDate(free.horizonUntil)}.`, 409, { horizonUntil: free.horizonUntil });
      if (!free.days.some((day) => day.date === date && day.slots.some((slot) => slot.start === time))) return refuse('SLOT_TAKEN', 'Ce créneau n’est plus libre.', 409);
    }
    // Rules 16-17 — the booking carries what the voucher gives for a cheaper slot: the added hour (an evening-weekend voucher on a day-week slot) and one free drink, each a 0 € line.
    const offeredHour = priced.twoHours && priced.twoHours.free && priced.twoHours.line ? priced.twoHours : null;
    const leftoverCents = priced.session.leftoverCents;
    const drink = leftoverCents > 0 || offeredHour ? giftDrink() : null;
    // Rules 5, 9, 16 — the equipment of the party: what the voucher holds of it is covered (« Personne supplémentaire × N — compris dans le bon »), a party beyond it is the recipient's to pay, a line of its own apart from the slot's supplement (rules 27, 31).
    const equipmentOwed = hook().equipmentFor ? hook().equipmentFor({ resourceId: resource.id, people: party.value, fulfilmentRef: 'use:equipment' }) : { ok: true, units: 0, line: null };
    if (!equipmentOwed.ok) return refuse(equipmentOwed.code, equipmentOwed.message, 409);
    const fulfilments = [
      { role: 'session', ...priced.session.line },
      ...(offeredHour ? [{ role: 'offered', ...offeredHour.line }] : []),
      ...(priced.extra ? [{ role: 'extra', ...priced.extra.line }] : []),
      ...(equipmentOwed.line ? [{ role: 'equipment', ...equipmentOwed.line }] : []),
    ];
    const confirmed = checkSlot ? {} : { confirmed: true };
    const held = [...contents.options, ...contents.addOns].map((o) => atSlot({ articleRef: o.articleRef, quantity: o.qty, ...confirmed }));
    const bought = added.value.map((o) => atSlot({ articleRef: o.articleRef, quantity: o.qty, ...confirmed }));
    const answer = engine.quote({
      lines: [...held, ...bought, ...(drink ? [{ articleRef: drink.articleRef, quantity: 1, offered: true }] : [])],
      fulfilments: fulfilments.map(({ role, ...line }) => ({ ...line, fulfilmentRef: `use:${role}` })),
    });
    if (answer.status !== 200) return refuse('PRICE_UNAVAILABLE', answer.body && answer.body.error ? answer.body.error : 'Prix indisponible.', 409);
    if (answer.refusals.length) return refuse('PRICE_UNAVAILABLE', answer.refusals[0].message, 409);
    const rows = answer.document.lines;
    const free = rows.slice();
    const take = (predicate) => { const index = free.findIndex(predicate); return index < 0 ? null : free.splice(index, 1)[0]; };
    const sessionRow = take((r) => r.fulfilmentRef === 'use:session');
    const extraRow = priced.extra ? take((r) => r.fulfilmentRef === 'use:extra') : null;
    const heldRows = held.map((o) => take((r) => r.articleKey === o.articleRef && !r.fulfilmentRef && !r.offered));
    const boughtRows = bought.map((o) => take((r) => r.articleKey === o.articleRef && !r.fulfilmentRef && !r.offered));
    const drinkRow = drink ? take((r) => r.articleKey === drink.articleRef && !r.fulfilmentRef && r.offered) : null;
    const hourRow = offeredHour ? take((r) => r.fulfilmentRef === 'use:offered') : null;
    const equipmentRow = equipmentOwed.line ? take((r) => r.fulfilmentRef === 'use:equipment') : null;
    const heldUnits = contents.equipment ? Math.min(contents.equipment.units, equipmentOwed.units) : 0;
    const equipmentCovered = equipmentRow && equipmentOwed.units > 0 ? Math.round((equipmentRow.totalCents * heldUnits) / equipmentOwed.units) : 0;
    const equipmentDue = equipmentRow ? equipmentRow.totalCents - equipmentCovered : 0;
    const unitsDue = equipmentOwed.units - heldUnits;
    const extraPeople = (qty, valueKey, cents) => ({
      kind: 'equipment', articleRef: equipmentOwed.line && equipmentOwed.line.articleRef, label: EXTRA_PERSON_LABEL, detail: null, qty, [valueKey]: cents,
    });
    if (!sessionRow || (equipmentOwed.line && !equipmentRow) || heldRows.includes(null) || boughtRows.includes(null) || (drink && !drinkRow)) return refuse('PRICE_UNAVAILABLE', 'Prix indisponible.', 409);
    // With the options in the comparison (rule 8) `coveredCents` is the covered total of the session and the options: the session's share is what remains once the options at the slot are taken out.
    const heldCents = heldRows.reduce((sum, row) => sum + row.totalCents, 0);
    const sessionCovered = priced.options ? Math.max(0, priced.session.coveredCents - heldCents) : priced.session.coveredCents;
    const covers = [
      { role: 'session', amountCents: sessionCovered },
      ...heldRows.map((row, i) => ({ articleRef: held[i].articleRef, amountCents: row.totalCents })),
      { role: 'equipment', amountCents: equipmentCovered },
    ].filter((cover) => cover.amountCents > 0);
    const coveredCents = covers.reduce((sum, cover) => sum + cover.amountCents, 0);
    const supplementCents = priced.session.supplementCents;
    const extrasRows = [...(extraRow ? [extraRow] : []), ...boughtRows];
    const dueCents = supplementCents + equipmentDue + extrasRows.reduce((sum, row) => sum + row.totalCents, 0);
    const supplementLabel = SUPPLEMENT_LABELS[priced.session.supplementCause] || SUPPLEMENT_LABELS.slot;
    // Rule 29 — what is paid online, line by line, as the recap reads it.
    const payItems = [
      { title: supplementLabel, quantity: 1, totalCents: supplementCents, vatRatePercent: Number(sessionRow.vatRate) || 0 },
      { title: EXTRA_PERSON_LABEL, quantity: unitsDue, totalCents: equipmentDue, vatRatePercent: equipmentRow ? Number(equipmentRow.vatRate) || 0 : 0 },
      ...(extraRow ? [{
        title: `Temps supplémentaire · ${durationText(extra)}`, quantity: 1, totalCents: extraRow.totalCents, vatRatePercent: Number(extraRow.vatRate) || 0,
      }] : []),
      ...boughtRows.map((row) => ({
        title: row.label, quantity: row.quantity, totalCents: row.totalCents, vatRatePercent: Number(row.vatRate) || 0,
      })),
    ].filter((item) => item.totalCents > 0);
    return {
      ok: true,
      date,
      time,
      endTime: priced.endTime,
      fulfilments,
      lines: [...held, ...bought, ...(drink ? [{ articleRef: drink.articleRef, quantity: 1, offered: true }] : [])],
      boughtCount: bought.length,
      leftoverCents,
      covers,
      coveredCents,
      supplementCents,
      dueCents,
      payItems,
      people: party.value,
      peopleLocked: party.locked,
      totalCents: answer.document.totals.totalCents,
      view: {
        date,
        start: time,
        end: priced.endTime,
        included: [
          { ...lineOf(sessionRow), articleRef: `resource:${resource.id}`, valueCents: sessionCovered, label: `${resource.name} · ${durationText(resource.minutes)}`, detail: sessionRow.detail },
          ...(heldUnits > 0 ? [extraPeople(heldUnits, 'valueCents', equipmentCovered)] : []),
          ...heldRows.map(lineOf),
        ],
        supplement: supplementCents > 0 ? { label: supplementLabel, cents: supplementCents } : null,
        gifts: [
          ...(hourRow ? [{ label: OFFERED_HOUR_LABEL, detail: durationText(offeredHour.minutes) }] : []),
          ...(drinkRow ? [{ label: 'Boisson offerte', detail: null }] : []),
        ],
        extras: [
          ...(equipmentDue > 0 ? [extraPeople(unitsDue, 'cents', equipmentDue)] : []),
          ...(extraRow ? [{ label: `Temps supplémentaire · ${durationText(extra)}`, detail: extraRow.detail || null, qty: 1, cents: extraRow.totalCents }] : []),
          ...boughtRows.map((row) => ({
            articleRef: row.articleKey, label: row.label, detail: row.detail || null, qty: row.quantity, cents: row.totalCents,
          })),
        ],
        extrasCents: extrasRows.reduce((sum, row) => sum + row.totalCents, 0),
        dueCents,
        totalCents: answer.document.totals.totalCents,
        vat: answer.document.vatByRate.map((row) => ({ rate: row.rate, cents: row.vatCents })),
      },
    };
  }

  function quote(request) {
    const found = voucherOf(request, request.visitor);
    if (!found.ok) return found;
    // The recipient back from the bank page: the voucher's own hold on the slot never takes the slot from its own recap.
    const own = uses.heldOf(found.voucher.id)[0];
    const holdRef = own ? own.holdRef : null;
    const composed = compose(found.voucher, found.contents, request, { holdRef });
    if (!composed.ok) return composed;
    const mode = modeOf(found.contents);
    const extraTimePrices = mode ? extraTimePricesAt(found.contents, composed.date, composed.time, mode.slotMinutes, holdRef) : [];
    return { ok: true, data: { ...composed.view, extraTimePrices } };
  }

  // ── booking and holding ──────────────────────────────────────────────────────────────────────────────────────────────

  const tenderOf = (voucher, composed) => ({
    method: 'prepaid', source: prepaidSource, ref: voucher.number, label: prepaidLabel, covers: composed.covers,
  });

  function bookingRequest(voucher, use, composed, { holdRef = null, channel = 'mon-bain', onlyPrepaid = false, linkId = null } = {}) {
    // The recipient as typed (first and last name apart); without a name, the fallback is a name for a new record only — it never renames a client already known.
    const customer = {
      name: use.name || 'Bénéficiaire du bon cadeau', nameIsFallback: !use.name, firstName: use.firstName || '', lastName: use.lastName || '', email: use.email, phone: use.phone, language: use.language === 'en' ? 'en' : 'fr',
    };
    return {
      resourceId: use.resourceId,
      date: use.date,
      start: use.startTime,
      end: use.endTime,
      customer,
      people: use.people,
      peopleLocked: composed.peopleLocked === true,
      fulfilments: composed.fulfilments,
      lines: composed.lines,
      tenders: [
        tenderOf(voucher, composed),
        ...(!onlyPrepaid && composed.dueCents > 0 ? [{ method: 'card', amountCents: composed.dueCents, source: `payment-link:${linkId}` }] : []),
      ],
      holdRef,
      weekendWindow: windowOf(rules.contentsOf(voucher)),
      channel,
      customerChannel: true,
      terms: use.termsVersionId ? { versionId: use.termsVersionId, ip: use.ip, userAgent: use.userAgent } : null,
      billing: use.billing ? JSON.parse(use.billing) : null,
      acceptedTotalCents: composed.totalCents,
      atPayment: linkId !== null,
      actor: 'public',
      now: now(),
    };
  }

  /** Throws the refusal `fn` returns, so the transaction around it rolls back every write. */
  const orThrow = (refusal) => { throw Object.assign(new Error(refusal.code), { refusal }); };
  const attempt = (work) => {
    try {
      return { ok: true, value: transaction(work) };
    } catch (error) {
      if (error && error.refusal) return error.refusal;
      throw error;
    }
  };

  const MAIL_KIND = 'voucher-use';
  const MAIL_LABEL = 'Confirmation Mon bain';
  const frDay = (iso) => rules.formatFrDate(iso);

  /** The first name the confirmation opens on: the use's own (the recipient's, as typed), else the voucher's recipient. */
  // The use stores one name; the voucher's beneficiary first name, when the use's name starts with it, is the whole first name (« Marie Claire »).
  const firstNameOfUse = (use, voucher) => {
    const name = String(use.name || '').trim();
    const recipient = String(voucher.recipientFirstName || '').trim();
    if (recipient && (!name || name.toLowerCase().startsWith(recipient.toLowerCase()))) return recipient;
    return sdk.coreModule('sessionMailFacts').firstNameOf(name);
  };

  const termsVersionOf = (use) => {
    const row = use.termsVersionId ? db.prepare('SELECT version FROM read_terms_versions WHERE id = ?').get(use.termsVersionId) : null;
    return row ? row.version : null;
  };

  const resourceNameIn = (contents, lang) => (lang === 'en' ? names('en').resourceName(contents.resource.id, contents.resource.name) : contents.resource.name);

  /** The slot as the booking stands now (« Prolonger », a move on the fiche, a changed party) over the use's, frozen when it was booked: the mail and its invitation say the live one (rule 9 of outside-stay-email-log). */
  function live(use) {
    const session = use.bookingId && hook() && typeof hook().sessionOf === 'function' ? hook().sessionOf(use.bookingId) : null;
    return session ? { ...use, date: session.date, startTime: session.start, endTime: session.end, people: session.people } : use;
  }

  /**
   * The confirmation of a booked use, through the stored template `voucher_use_confirmation`, in the use's language (rule 19); the core records it. The calendar invitation travels with it, on the
   * first send and on « Renvoyer », under the same `uid` (rules 8-9 of specs/emails/session-confirmation-warm-and-calendar.md).
   */
  function deliverConfirmation(stored, voucher, contents, view, { to = stored.email } = {}) {
    const use = live(stored);
    // Rule 19 — built for the side the core really uses (a template without English leaves in French, facts included).
    const factsIn = (lang) => {
      const english = lang === 'en' ? names('en') : null;
      const shown = english ? texts.localize({ included: view.included, extras: view.extras, supplement: view.supplement }, 'en', { names: english }) : view;
      const app = use.bookingId ? sdk.core.outsideSessionApp() : null;
      const appUrl = app ? String(app.urlOf(use.bookingId) || '') : '';
      const facts = useFacts({
        lang,
        money,
        companyName: companyName(),
        address: address(),
        title: contents.title,
        resourceName: resourceNameIn(contents, lang),
        date: use.date,
        start: use.startTime,
        end: use.endTime,
        people: use.people,
        view,
        shown: { ...view, ...shown },
        dueCents: use.dueCents,
        number: voucher.number,
        resource: db.prepare('SELECT * FROM read_resources WHERE id = ?').get(contents.resource.id) || null,
        db,
        names: english,
        firstName: firstNameOfUse(use, voucher),
        termsVersion: termsVersionOf(use),
      });
      // specs/guest-app/guest-app-bath-session-access.md rule 3 — the link of « Mon bain », while the app is on for the booking's resource.
      return { vars: { ...facts.vars, sessionAppUrl: appUrl }, flags: { ...facts.flags, hasSessionApp: appUrl.length > 0 } };
    };
    return sendTemplate({
      stableKey: 'voucher_use_confirmation',
      to,
      lang: use.language === 'en' ? 'en' : 'fr',
      vars: factsIn,
      invitation: (usedLang) => ({
        uid: `voucher-use-${use.id}`,
        date: use.date,
        start: use.startTime,
        end: use.endTime,
        attendee: { name: use.name || [voucher.recipientFirstName, voucher.recipientLastName].filter(Boolean).join(' ') || to, email: to },
        summaryName: resourceNameIn(contents, usedLang),
      }),
      key: `gift-voucher-use:${use.id}`,
      record: {
        kind: MAIL_KIND,
        label: MAIL_LABEL,
        mailKey: `gift-voucher-use:${use.id}`,
        saleId: use.saleId,
        ficheUrl: use.bookingId ? `/passages/${Number(use.bookingId)}` : null,
        clientLabel: use.name || [voucher.recipientFirstName, voucher.recipientLastName].filter(Boolean).join(' '),
        placeLabel: `Séance du ${frDay(use.date)}`,
      },
    });
  }

  /** Rule 13 of the outside-stay e-mail spec — no retry follows, so the failure itself is told to the operator. */
  function sendConfirmation(use, voucher, contents, composed) {
    Promise.resolve().then(() => deliverConfirmation(use, voucher, contents, composed.view)).catch(() => {
      notify(mailFailedNotice({
        label: MAIL_LABEL, name: use.name || [voucher.recipientFirstName, voucher.recipientLastName].filter(Boolean).join(' ') || use.email, date: frDay(use.date),
      }));
    });
  }

  const refusedByOwner = (message) => Object.assign(new Error(message), { refused: true });

  /** « Renvoyer » (rule 9): the booked use as it stands, in its language. Refused when the use or its session is gone or cancelled, or the template is switched off. */
  async function resendConfirmation({ mailKey, to }) {
    const use = uses.find(Number(String(mailKey || '').replace('gift-voucher-use:', '')));
    if (!use || use.state !== 'booked') throw refusedByOwner('La réservation n’existe plus.');
    const voucher = vouchers.find(use.voucherId);
    const contents = voucher ? rules.contentsOf(voucher) : null;
    if (!voucher || contents.kind !== 'resource' || !contents.resource) throw refusedByOwner('Le bon n’existe plus.');
    if (saleCancelled(use.saleId)) throw refusedByOwner('La séance est annulée.');
    const done = await deliverConfirmation(use, voucher, contents, JSON.parse(use.recap || '{}'), { to });
    if (done && done.skipped === 'disabled') throw refusedByOwner('Le modèle de l’e-mail est désactivé.');
  }

  const CANCEL_KIND = 'voucher-use-cancellation';
  const CANCEL_LABEL = 'Annulation de séance';
  const CANCEL_KEY_PREFIX = 'gift-voucher-use-cancellation:';

  /**
   * The notice of a cancelled session booked with a gift voucher (rule 9 of specs/emails/stay-confirmation-calendar-invitation.md): the stored template `session_cancellation_notice`, with the
   * cancellation of the calendar event of the confirmation (same `uid`). `slot` is the session as the booking stood when it was deleted; without it, as the use recorded it. → what `sendTemplate` answers.
   */
  function deliverCancellation(stored, voucher, contents, { to = stored.email, slot = null } = {}) {
    const use = slot ? { ...stored, ...slot } : stored;
    const name = use.name || [voucher.recipientFirstName, voucher.recipientLastName].filter(Boolean).join(' ');
    const mailKey = `${CANCEL_KEY_PREFIX}${use.id}`;
    return sendTemplate({
      stableKey: 'session_cancellation_notice',
      to,
      lang: use.language === 'en' ? 'en' : 'fr',
      vars: (lang) => {
        const warm = sdk.coreModule('sessionMailFacts').sessionMailFacts({
          lang, resourceName: resourceNameIn(contents, lang), date: use.date, start: use.startTime, end: use.endTime, firstName: firstNameOfUse(use, voucher),
        });
        return { vars: warm.vars, flags: warm.flags };
      },
      invitation: (usedLang) => ({
        uid: `voucher-use-${use.id}`,
        date: use.date,
        start: use.startTime,
        end: use.endTime,
        attendee: { name: name || to, email: to },
        summaryName: resourceNameIn(contents, usedLang),
        cancel: true,
        confirmationMailKey: `gift-voucher-use:${use.id}`,
      }),
      key: mailKey,
      record: {
        kind: CANCEL_KIND,
        label: CANCEL_LABEL,
        mailKey,
        saleId: use.saleId,
        clientLabel: name,
        placeLabel: `Séance du ${frDay(use.date)}`,
      },
    });
  }

  /** The notice, from the delete of the booking (`slot`: the session as it stood) and from « Renvoyer » (the use as recorded). Refused when the use or its voucher is gone, or the template is switched off. */
  async function sendCancellation({ mailKey, to, slot = null }) {
    const use = uses.find(Number(String(mailKey || '').replace(CANCEL_KEY_PREFIX, '')));
    if (!use || use.state !== 'booked') throw refusedByOwner('La réservation n’existe plus.');
    const voucher = vouchers.find(use.voucherId);
    const contents = voucher ? rules.contentsOf(voucher) : null;
    if (!voucher || contents.kind !== 'resource' || !contents.resource) throw refusedByOwner('Le bon n’existe plus.');
    const done = await deliverCancellation(use, voucher, contents, { to, slot });
    if (done && done.skipped === 'disabled') throw refusedByOwner('Le modèle de l’e-mail est désactivé.');
  }

  /** Rule 16 — what a cheaper slot left of the voucher's value is traced on the voucher (nothing is kept as a balance): « Écart de créneau ». */
  function traceGap(voucher, composed) {
    if (composed.leftoverCents > 0) unused.record({ voucherId: voucher.id, label: GAP_LABEL, valueCents: composed.leftoverCents });
  }

  function bookNow(voucher, contents, composed, fields) {
    const booked = attempt(() => {
      const use = uses.insert({ ...fields, dueCents: 0, heldUntil: now() });
      const held = redemption.holdForUse({ useId: use.id, voucherId: voucher.id });
      if (!held.ok) orThrow(held);
      const done = hook().bookOutside(bookingRequest(voucher, use, composed));
      if (!done.ok) orThrow(refuse(done.code, done.message, 409));
      redemption.settleUse({ useId: use.id, bookingId: done.bookingId });
      traceGap(voucher, composed);
      uses.setBooked(use.id, { bookingId: done.bookingId, saleId: done.saleId });
      return { use: uses.find(use.id), done };
    });
    if (!booked.ok) return booked;
    sendConfirmation(booked.value.use, voucher, contents, composed);
    // The operator is told once the booking is committed, never from inside the transaction.
    if (booked.value.done.announce) booked.value.done.announce();
    return { ok: true, data: { booked: true, bookingId: booked.value.done.bookingId, date: composed.date, start: composed.time, end: composed.endTime } };
  }

  async function holdAndLink(voucher, contents, composed, fields, returnUrl) {
    const heldUntil = new Date(now().getTime() + HOLD_MINUTES * 60 * 1000);
    const created = attempt(() => {
      const use = uses.insert({ ...fields, dueCents: composed.dueCents, heldUntil });
      const slot = hook().hold({
        resourceId: use.resourceId, date: use.date, start: use.startTime, end: use.endTime, ref: use.holdRef, minutes: HOLD_MINUTES, customerChannel: true, now: now(),
      });
      if (!slot.ok) orThrow(refuse(slot.code, slot.message, 409));
      const held = redemption.holdForUse({ useId: use.id, voucherId: voucher.id });
      if (!held.ok) orThrow(held);
      return use;
    });
    if (!created.ok) return created;
    const use = created.value;
    let link;
    try {
      link = await payments.saleLink({
        source: basketSource,
        ref: use.id,
        title: `${contents.title} · reste à payer`,
        amountCents: composed.dueCents,
        validityMinutes: HOLD_MINUTES,
        ...(composed.payItems.length && composed.payItems.reduce((sum, item) => sum + item.totalCents, 0) === composed.dueCents ? { items: composed.payItems } : {}),
      }, { redirectUrl: returnUrl ? `${returnUrl}${returnUrl.includes('?') ? '&' : '?'}gf_ref=${use.ref}` : null });
    } catch (error) {
      lapse(use, 'link-failed');
      if (error && error.error === 'NO_PAYMENT_PROVIDER') return refuse('ONLINE_SALE_UNAVAILABLE', 'Le paiement en ligne n’est pas disponible pour le moment.', 409);
      return refuse('PAYMENT_PROVIDER_ERROR', 'Le paiement n’a pas pu être préparé, réessayer.', 502);
    }
    uses.setLink(use.id, link.linkId);
    return { ok: true, data: { payUrl: link.url, heldUntil: heldUntil.toISOString(), dueCents: composed.dueCents } };
  }

  /** The 15 minutes ended (or the use was replaced): the slot and the voucher are free again; a use already booked is never touched. */
  function lapse(use, reason) {
    transaction(() => {
      if (!uses.setState(use.id, 'lapsed', reason)) return;
      hook() && hook().release(use.holdRef);
      redemption.releaseUse(use.id, reason);
    });
    if (use.linkId && payments.withdrawLink) payments.withdrawLink(use.linkId).catch(() => {});
  }

  async function confirm(request) {
    const found = voucherOf(request, request.visitor);
    if (!found.ok) return found;
    const { voucher, contents } = found;
    const email = typeof request.email === 'string' ? request.email.trim() : '';
    const phone = typeof request.phone === 'string' ? request.phone.trim() : '';
    if (!isValidEmailAddress(email)) return refuse('EMAIL_INVALID', 'Adresse e-mail invalide.');
    if (!PHONE.test(phone)) return refuse('PHONE_INVALID', 'Numéro de téléphone invalide.');
    const text = (value) => (typeof value === 'string' ? value.trim().slice(0, 80) : '');
    const given = text(request.firstName) || text(request.lastName) ? `${text(request.firstName)} ${text(request.lastName)}`.trim() : text(request.name);
    const typedPeople = request.people === undefined || request.people === null ? null : asInt(request.people);
    const people = Number(contents.people) > 0 && typedPeople === null ? Number(contents.people) : typedPeople;
    const maxPeople = limitsOf(contents.resource.id).maxPeople || MAX_PEOPLE;
    if (people !== null && !(Number.isInteger(people) && people >= 1 && people <= maxPeople)) return refuse('PEOPLE_INVALID', `Nombre de personnes : de 1 à ${maxPeople}.`, 400, { field: 'people' });
    const unpublished = terms.current('resource') === null;
    if (unpublished) return refuse('TERMS_UNPUBLISHED', 'Les conditions de réservation ne sont pas encore publiées : la réservation n’est pas ouverte.', 409);
    const owed = terms.requireAccepted({ activity: 'resource', versionId: request.termsVersionId, subjectType: 'outsideBooking' });
    if (owed) {
      const current = terms.current('resource');
      return refuse(owed, owed === 'TERMS_OUTDATED' ? 'Les conditions ont changé : relire et accepter la dernière version.' : 'Les conditions doivent être acceptées.', 400, {
        field: 'terms', ...(owed === 'TERMS_OUTDATED' ? { currentVersionId: current.id, currentVersion: current.version } : {}),
      });
    }
    uses.heldOf(voucher.id).forEach((previous) => lapse(previous, 'replaced'));
    const composed = compose(voucher, contents, request);
    if (!composed.ok) return composed;
    // The end the recap showed: when the offered hour (rule 17) was decided otherwise since — the doubled block taken meanwhile — the choice is not silently downgraded.
    if (typeof request.end === 'string' && request.end && request.end !== composed.endTime) {
      return refuse('RECAP_CHANGED', 'Le créneau a changé depuis le récapitulatif (heure offerte, durée) : relire le récapitulatif avant de confirmer.', 409);
    }
    // Session-booking-billing-address rules 2-3 — the address of the invoice is asked only when something is left to pay; a connector older than the « Facturation » group sends none, and the placeholder covers it.
    let billed = null;
    if (composed.dueCents > 0 && request.billing !== undefined) {
      billed = readBilling(request.billing, { name: false });
      if (!billed.ok) return refuse('BILLING_INVALID', billed.message, 400, { field: billed.field });
    }
    const visitor = request.visitor || {};
    const fields = {
      voucherId: voucher.id,
      resourceId: contents.resource.id,
      date: composed.date,
      startTime: composed.time,
      endTime: composed.endTime,
      extraMinutes: Number(asInt(request.extraMinutes)) || 0,
      addOns: composed.lines.slice(contents.options.length + contents.addOns.length, contents.options.length + contents.addOns.length + composed.boughtCount).map((l) => ({ articleRef: l.articleRef, qty: l.quantity })),
      firstName: text(request.firstName),
      lastName: text(request.lastName),
      name: given || [voucher.recipientFirstName, voucher.recipientLastName].filter(Boolean).join(' '),
      people,
      recap: composed.view,
      language: request.language === 'en' ? 'en' : 'fr',
      email,
      phone,
      termsVersionId: terms.current('resource').id,
      userAgent: visitor.userAgent || null,
      ip: visitor.ip || null,
      billing: billed ? billed.value : null,
    };
    return composed.dueCents === 0
      ? bookNow(voucher, contents, composed, fields)
      : holdAndLink(voucher, contents, composed, fields, request.returnUrl || null);
  }

  // ── the bank's word ───────────────────────────────────────────────────────────────────────────────────────────────────

  // The core flags the payment « à rembourser » on the answer's `refundOwed`.
  const owedBack = (reason) => {
    const outcome = { reason };
    outcome.refundOwed = true;
    return outcome;
  };
  const unhonoured = (use, reason) => {
    // The money is owed back on its payment; the voucher and the slot the use still held are given back with it, as `lapse` does (a lapsed use holds nothing: `releaseUse` finds no hold).
    transaction(() => {
      uses.setState(use.id, 'refund_owed', reason);
      if (use.state === 'held') hook() && hook().release(use.holdRef);
      redemption.releaseUse(use.id, reason);
    });
    const element = catalogue.element(`resource:${use.resourceId}`);
    notify(refundNotice({
      resourceName: (element && element.label) || 'Séance', date: use.date, start: use.startTime, end: use.endTime, name: use.name, amountCents: use.dueCents, reason,
    }));
    return owedBack(reason);
  };

  /** Rule 17 — what the confirmation decided about the offered hour, read back from the recap it stored: the payment books exactly that composition, whatever was freed or taken since. */
  const confirmedOfferedHour = (use) => {
    const recap = JSON.parse(use.recap || '{}');
    return Array.isArray(recap.gifts) && recap.gifts.some((gift) => gift.label === OFFERED_HOUR_LABEL);
  };

  /**
   * The remainder was paid — on time or late. Books the session and settles the voucher in one transaction. When the slot was taken after the hold lapsed, or the voucher was used
   * meanwhile, the money is flagged « à rembourser » on its payment link — the core's own refund line for a payment a basket cannot honour, which its journal already lists —
   * and the voucher stays intact.
   */
  function paid({ ref, linkId, amountCents }) {
    const use = uses.find(ref);
    if (!use) return owedBack('réservation de séance introuvable');
    if (use.state === 'booked') return { effect: 'bath-already-booked' };
    if (use.state === 'refund_owed') return owedBack(use.note || 'séance déjà refusée');
    const voucher = vouchers.find(use.voucherId);
    const contents = rules.contentsOf(voucher);
    if (!voucher || voucher.cancelledAt || contents.kind !== 'resource') return unhonoured(use, 'bon cadeau annulé');
    const composed = compose(voucher, contents, {
      start: `${use.date}T${use.startTime}`, extraMinutes: use.extraMinutes, people: use.people, addOns: JSON.parse(use.addOns || '[]'),
    }, { checkSlot: false, holdRef: use.state === 'held' ? use.holdRef : null, frozenHour: confirmedOfferedHour(use) });
    if (!composed.ok) return unhonoured(use, composed.message);
    if (composed.endTime !== use.endTime || composed.time !== use.startTime) return unhonoured(use, 'créneau différent de celui confirmé');
    if (Number(amountCents) !== composed.dueCents) return unhonoured(use, 'montant payé différent du reste à payer');
    const stillHeld = use.state === 'held';
    const booked = attempt(() => {
      if (!stillHeld) {
        const held = redemption.holdForUse({ useId: use.id, voucherId: voucher.id });
        if (!held.ok) orThrow(refuse('VOUCHER_UNAVAILABLE', 'bon cadeau déjà utilisé', 409));
      }
      const done = hook().bookOutside(bookingRequest(voucher, use, composed, { holdRef: stillHeld ? use.holdRef : null, linkId }));
      if (!done.ok) orThrow(refuse(done.code, done.code === 'SLOT_TAKEN' ? 'créneau pris entre-temps' : done.message, 409));
      redemption.settleUse({ useId: use.id, bookingId: done.bookingId });
      traceGap(voucher, composed);
      uses.setBooked(use.id, { bookingId: done.bookingId, saleId: done.saleId });
      return done;
    });
    if (!booked.ok) return unhonoured(use, booked.message);
    if (booked.value.announce) booked.value.announce();
    sendConfirmation(uses.find(use.id), voucher, contents, composed);
    return { effect: 'bath-booked' };
  }

  /** Rule 16 — what the return page of a remainder reads: by the use's unguessable ref, no name, no e-mail. */
  async function status(ref) {
    let use = typeof ref === 'string' && /^[0-9a-f]{32}$/.test(ref) ? uses.findByRef(ref) : null;
    if (!use) return refuse('ORDER_NOT_FOUND', 'Réservation introuvable.', 404);
    // The visitor waits on the return page: the open link is read now rather than at the next poll, and a paid one books the session on the spot.
    if (use.state === 'held' && use.linkId && payments.refreshLink) {
      await payments.refreshLink(use.linkId).catch(() => {});
      use = uses.find(use.id);
    }
    const element = catalogue.element(`resource:${use.resourceId}`);
    return {
      ok: true,
      data: {
        state: { held: 'held', booked: 'booked', lapsed: 'lapsed', refund_owed: 'refundOwed' }[use.state],
        resourceName: (element && element.label) || '',
        resourceId: use.resourceId,
        date: use.date,
        start: use.startTime,
        end: use.endTime,
        people: use.people,
        recap: JSON.parse(use.recap || '{}'),
      },
    };
  }

  /** The job: every use whose 15 minutes ended unpaid gives its slot and its voucher back. → how many. */
  function lapseDue() {
    const due = uses.dueLapsed(now());
    due.forEach((use) => lapse(use, 'lapsed'));
    return due.length;
  }

  /** A voucher was cancelled: what its uses held goes back with it, the money paid for one later is owed back by the payment's own path. */
  function lapseVoucher(voucherId) {
    uses.heldOf(voucherId).forEach((use) => lapse(use, 'voucher-cancelled'));
  }

  /** Rule 15 — what a voucher paid for and the client did not take: traced on the voucher, shown in its detail as « Écart non utilisé ». */
  function traceUnused({ ref, label, valueCents }) {
    const voucher = vouchers.findByNumber(ref);
    if (!voucher) return;
    unused.record({ voucherId: voucher.id, label, valueCents });
  }

  return {
    open, slots, quote, confirm, paid, status, lapseDue, lapseVoucher, traceUnused, resendConfirmation, sendCancellation,
  };
}

module.exports = { createUseService, HOLD_MINUTES };
