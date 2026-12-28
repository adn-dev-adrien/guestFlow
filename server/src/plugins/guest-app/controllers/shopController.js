/**
 * `GET /public/v1/guest/shop` — the sellable catalogue of the stay's lodging, ready to render
 * (specs/guest-app/guest-app.md rules 23-27). Prices and labels are GuestFlow's, per lodging, through the core
 * projections the website shows; the free / included state is `sellable.js`'s; the shop is open exactly
 * when the fiche takes mid-stay extras; the service hours of §3.G come from `serviceHours.js`.
 *
 * `GET /shop/resources/:id/slots` — the bookable slots of an hourly resource, read from the resource planning
 * by the scheduler `hourly-resources` declares (rules 28-31); `POST /shop/delivery-slots` — the delivery times
 * of a cart's staff-prepared items (rules 41-42).
 */

const sdk = require('../../sdk');
const { parisDate } = require('../currentStay');
const { BREAKFAST, DEFAULT_BREAKFAST_TIME, remainingMornings, shopItems, stayConsumption } = require('../sellable');
const { languageOf } = require('../language');
const { composedNameOf } = require('../stayNaming');
const { fail, refusal } = require('../refusals');
const { shopStockView } = require('../stock');
const { deliveryQuestion, sessionLabel } = require('../orderLabels');
const bathPlan = require('../bathPlan');
const {
  breakfastServed, deliveryPicker, deliveryTimes, ignitionInHours, serviceState,
} = require('../serviceHours');

const publicHttp = sdk.coreModule('publicHttp');
const { toPublicOption, toPublicResource, hoursLabel, isOfferedPlural } = sdk.coreModule('publicCatalogProjection');
const { isDirectChannel } = sdk.coreModule('platformNameFormat');
const { isOffered } = sdk.coreModule('resourceOffer');
const paymentProviders = sdk.coreModule('paymentProviders');
const { roundMoney } = sdk.coreModule('money');
const { groupOptionsByCategory } = sdk.coreModule('optionGrouping');
const { isRealIsoDay } = sdk.coreModule('stayDates');
const { toParisIso } = sdk.coreModule('stayWindow');

// Rule 26 — hourly resources are sold in « Bien-être »; what has no category closes the list.
const WELLNESS = 'Bien-être';

// Rule 28, §6.4 — the guest is shown only the slots it can book.
const BOOKABLE = Object.freeze(new Set(['free', 'evening']));
const ORDER_KINDS = Object.freeze(['option', 'breakfast', 'resource']);
const MAX_LINES = 20;

const LABELS = Object.freeze({
  fr: Object.freeze({
    included: 'Inclus',
    stayIncluded: 'Compris dans votre séjour',
    offered: 'Offert',
    eveningRate: 'tarif soirée',
    eveningExtra: (price) => `+ ${price} soirée`,
    bathClosed: 'Fermé',
    moveLocked: 'La séance a commencé : elle ne peut plus être déplacée.',
    bathFull: 'Complet',
    includedHours: (hours) => `${hours} comprise${hours === '1 h' ? '' : 's'} dans votre séjour, à programmer`,
    perPersonPerMorning: 'par personne et par matin',
    payOnArrival: 'Régler à l’arrivée',
    addToBill: 'Ajouter à ma note',
    closed: 'La boutique est fermée. Bon retour chez vous !',
    noDeliveryLeft: 'Plus disponible pour votre séjour',
    shopClosed: 'Boutique fermée',
    alreadyTaken: 'Déjà prévu pour votre séjour',
    allServed: 'Déjà prévu pour tout le monde',
    wellness: WELLNESS,
    other: 'Autres',
    unitsLeft: (n) => `${n} offert${n > 1 ? 's' : ''} avec votre séjour`,
    unitsUsed: (n) => `${n} offert${n > 1 ? 's' : ''} — déjà utilisé${n > 1 ? 's' : ''}`,
    minutesLeft: (minutes) => `${hoursLabel(minutes)} offerte${isOfferedPlural(minutes) ? 's' : ''} avec votre séjour`,
    minutesUsed: (minutes) => {
      const s = isOfferedPlural(minutes) ? 's' : '';
      return `${hoursLabel(minutes)} offerte${s} — déjà utilisée${s}`;
    },
  }),
  en: Object.freeze({
    included: 'Included',
    stayIncluded: 'Included in your stay',
    offered: 'Free',
    eveningRate: 'evening rate',
    eveningExtra: (price) => `+ ${price} evening`,
    bathClosed: 'Closed',
    moveLocked: 'The session has started: it can no longer be moved.',
    bathFull: 'Full',
    includedHours: (hours) => `${hours} included in your stay, to schedule`,
    perPersonPerMorning: 'per person per morning',
    payOnArrival: 'Pay on arrival',
    addToBill: 'Add to my bill',
    closed: 'The shop is closed. Safe travels home!',
    noDeliveryLeft: 'No longer available for your stay',
    shopClosed: 'Shop closed',
    alreadyTaken: 'Already booked for your stay',
    allServed: 'Already covered for everyone',
    wellness: 'Wellness',
    other: 'Other',
    unitsLeft: (n) => `${n} included with your stay`,
    unitsUsed: (n) => `${n} included — already used`,
    minutesLeft: (minutes) => `${hoursLabel(minutes)} included with your stay`,
    minutesUsed: (minutes) => `${hoursLabel(minutes)} included — already used`,
  }),
});

const MONEY = Object.freeze({ fr: 'fr-FR', en: 'en-GB' });

const parisClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** « mer. 8 juil. » / « Wed 8 Jul »: a morning as the picker prints it. */
function morningLabel(ymd, lang) {
  return new Intl.DateTimeFormat(MONEY[lang], { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
    .format(new Date(`${ymd}T12:00:00Z`));
}

/** « 12 € », « 4,50 € » / « €12 », « €4.50 »: the guest app prints it as it is. */
function priceLabel(amount, lang) {
  const whole = Number.isInteger(amount);
  return new Intl.NumberFormat(MONEY[lang], {
    style: 'currency', currency: 'EUR', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2,
  }).format(amount);
}

const unitsText = (n, lang) => String(n).replace('.', lang === 'fr' ? ',' : '.');

/**
 * Rules 27, 65, 104 — the shop is open while the core takes the stay's orders: `arrival` (the stay clock has not reached the
 * arrival) or `departure`; `closed` once the end-of-stay complement is collected or when the stay is not a live reservation.
 */
function shopState(collection) {
  return collection === 'arrival' || collection === 'departure' ? { open: true, closedReason: null } : { open: false, closedReason: 'closed' };
}

function freeLeftLabel(sold, L, lang, includedState = null) {
  if (sold.freeUnits) {
    const { granted, left } = sold.freeUnits;
    return left > 0 ? L.unitsLeft(unitsText(left, lang)) : L.unitsUsed(unitsText(granted, lang));
  }
  if (sold.freeMinutes) {
    const { granted, left } = sold.freeMinutes;
    if (left > 0) return L.minutesLeft(left);
    // The hour is consumed by a line the stay holds and has not placed yet: it is still the guest's, never « déjà utilisée ».
    if (includedState && includedState.total > includedState.placed) return L.includedHours(hoursLabel(Math.round((includedState.total - includedState.placed) * 60)));
    return L.minutesUsed(granted);
  }
  return null;
}

/**
 * Rule 27bis — what the app needs to order a breakfast: its state, the mornings still possible and the
 * ones the stay already has, with their hour.
 */
function breakfastFields(sold, {
  lang, stay, extras, today, time, schedule,
}) {
  const serviceTime = sold.row.breakfastTime || DEFAULT_BREAKFAST_TIME;
  // Composed-stay-guest-lifecycle rule 3 — a composed stay can hold the breakfast on several lines (one per property, or stay-wide): the mornings are read from all of them.
  const lines = extras.optionLines.filter((l) => Number(l.optionId) === Number(sold.row.id));
  const served = breakfastServed(schedule);
  return {
    state: sold.included ? 'included' : 'sold',
    defaultTime: serviceTime,
    mornings: remainingMornings({ startDate: stay.startDate, endDate: stay.endDate, today, time, serviceTime })
      .filter((date) => served(date, serviceTime))
      .map((date) => ({ date, label: morningLabel(date, lang) })),
    occurrences: lines.flatMap((line) => line.cardOccurrences)
      .filter((o) => o && o.date)
      .map((o) => ({ date: String(o.date).slice(0, 10), time: String(o.time || serviceTime) }))
      .filter((o, i, all) => all.findIndex((other) => other.date === o.date) === i),
  };
}

/** Rule 39 — prepared by the staff, so delivered at a time of the service: options only (rule 31 governs the bath). */
const isStaffItem = (sold) => sold.kind === 'option' && Number(sold.item.needsStaff) === 1;

const positiveId = (value) => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN);

/**
 * `POST /shop/delivery-slots` — `{ lines: [{ kind, id, … }] }`, 1 to 20 lines; the other keys of a cart line are not read.
 * → the refusal key (refusals.js) or null.
 */
function deliveryLinesError(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => k !== 'lines')) return 'invalidRequest';
  if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > MAX_LINES) return 'invalidCart';
  const bad = body.lines.some((line) => !line || typeof line !== 'object' || Array.isArray(line)
    || !ORDER_KINDS.includes(line.kind) || !Number.isInteger(line.id) || line.id <= 0);
  return bad ? 'invalidLine' : null;
}

function buildShopController({
  items, stayLines, orders, serviceHours, stock, scheduler, translator, now, orderCollection,
  fulfilment = () => ({ mode: 'delivery', place: null }), demoPricing = null, capacityOf = () => 0,
}) {
  /** Rule 67 — where the core collects an order of this stay: the shop's and the orders' one reading. A demo stay is read on its transient copy. */
  const collectionOf = (stay) => (stay.demo ? demoPricing.collectionOf(stay, now()) : orderCollection(stay.id, now()));

  /** Demo mode rule 9 — the fictitious stay holds nothing yet: no line, no free unit granted, no order. */
  const demoExtras = (stay) => ({
    window: { kind: stay.kind, startDate: stay.startDate },
    platform: stay.platform,
    grantedFreeUnitsByOption: null,
    optionLines: [],
    resourceLines: [],
  });

  /**
   * Rules 25, 42, 115 — why an item cannot be ordered: the cleaning the stay already has, or staff-prepared with no delivery
   * time left before the check-out.
   */
  function unavailableReason(sold, {
    L, stay, schedule, at, closed,
  }) {
    // specs/pricing/hourly-absences.md rule 12ter — every article, never the bath (rules 5-9 govern it).
    if (closed && !sold.hourly) return L.shopClosed;
    if (sold.alreadyTaken) return L.alreadyTaken;
    if (sold.personsLeft === 0) return L.allServed;
    if (isStaffItem(sold) && !deliveryTimes({ now: at, stay, leadMinutes: sold.item.leadMinutes, schedule }).length) return L.noDeliveryLeft;
    return null;
  }

  /** Rule 24 — the core projection for the stay's lodging, plus the guest app's own fields. */
  // Rule 21 of specs/resources/per-person-equipment.md — the equipment a bath session may carry, with its unit price read from the engine (never computed in the app).
  // Offered only while the stay's lodging sells the article: the quote prices nothing else.
  const equipmentSoldBy = (row, options) => Boolean(row.equipmentArticleRef)
    && options.some((o) => `option:${Number(o.id)}` === String(row.equipmentArticleRef));

  /** The equipment article's title in the guest's language, through the shop's translation lookup. */
  function equipmentTitle(row, options, lang) {
    const found = options.find((o) => `option:${Number(o.id)}` === String(row.equipmentArticleRef));
    if (!found) return null;
    const tr = translator(lang);
    return (tr && tr.optionTitle(Number(found.id), found.title)) || found.title;
  }

  function equipmentFieldOf(row, lang, stay, options) {
    const offer = sdk.core.resourceBookingOffer();
    if (!row.equipmentArticleRef || !offer || typeof offer.equipmentFor !== 'function' || !equipmentSoldBy(row, options)) return {};
    const owed = offer.equipmentFor({
      resourceId: row.id, count: 1, customer: 'hosted', propertyId: stay ? stay.propertyId : null,
    });
    if (!owed.ok || !owed.line) return {};
    const limits = offer.limits({ resourceId: row.id });
    return {
      equipment: {
        label: equipmentTitle(row, options, lang) || owed.label, max: limits.ok ? limits.maxPeople : 20, unitLabel: priceLabel(owed.line.unitCents / 100, lang),
      },
    };
  }

  /**
   * specs/linen/bathrobe-stay-option.md rules 6-7 — the count a guest may adjust on the bath linen (people served, the party by default) and on the bathrobe (units, adults + teens
   * by default): `{ kind, default, min, max }`, said by the server. The order's `quantity` is that count; sent none, the server's default.
   */
  function countOf(kind, row, stay, personsLeft = null) {
    if (kind !== 'option' || !stay) return null;
    const isRobe = Number(row.countsAsBathrobe || 0) === 1;
    if (!isRobe && !(row.autoOptionType === 'bathroom_linen' && row.priceType === 'per_person')) return null;
    const party = (Number(stay.adults) || 0) + (Number(stay.teens) || 0) + (Number(stay.children) || 0);
    const capacity = capacityOf(stay.propertyId);
    if (isRobe) return { kind: 'bathrobes', default: Math.max(1, (Number(stay.adults) || 0) + (Number(stay.teens) || 0)), min: 1, max: Math.max(1, party, capacity) };
    // The engine serves a per-person line at most max(1, party, capacity) people: the sheet opens on, and stops at, what the stay's own lines leave.
    const left = personsLeft === null ? Math.max(1, party, capacity) : personsLeft;
    return { kind: 'persons', default: Math.min(Math.max(1, party), left), min: left > 0 ? 1 : 0, max: left };
  }

  /** The most units one order may hold of a sold item: its count's own maximum when it has a count, else its `maxQuantity`. */
  function quantityBoundOf(sold, stay) {
    // Rule 115 — one cleaning per stay, whatever the article's own bound.
    if (sold.kind === 'option' && sold.row.autoOptionType === 'cleaning') return 1;
    const count = countOf(sold.kind, sold.row, stay, sold.personsLeft ?? null);
    return count ? count.max : Number(sold.item.maxQuantity);
  }

  function itemView(sold, context) {
    const { lang, translate, L, mediaPaths } = context;
    const { kind, row, item } = sold;
    const projected = kind === 'resource' ? toPublicResource(row, lang, translate) : toPublicOption(row, lang, translate);
    const included = sold.included;
    const shortDescription = (lang === 'en' && item.shortDescriptionEn) || item.shortDescriptionFr || null;
    const mediaPath = item.mediaId ? mediaPaths.get(Number(item.mediaId)) : null;
    const includedHours = sold.hourly ? includedStateOf(sold, context.extras) : null;
    const freeLabel = included ? null : freeLeftLabel(sold, L, lang, includedHours);
    const unavailable = unavailableReason(sold, context);
    // Rule 37quater — a tracked article says what is left; the breakfast and the bath have no stock.
    const stockState = kind === BREAKFAST ? null : context.stocks.get(`${kind}:${Number(row.id)}`);
    const stockView = stockState ? shopStockView(stockState, item.maxQuantity, lang) : null;
    return {
      kind,
      id: projected.id,
      title: kind === 'resource' ? projected.name : projected.title,
      shortDescription,
      imageUrl: mediaPath ? `/uploads/${mediaPath}` : null,
      price: included ? 0 : projected.price,
      priceLabel: included ? L.included : priceLabel(projected.price, lang),
      // Rule 27bis — the breakfast is shown « par personne et par matin », whatever its catalogue unit says.
      // Rule 24 — « au séjour » is the plain case and says nothing under a price; « par personne », « par nuit » stay.
      priceUnitLabel: included || row.priceType === 'per_stay' ? null : (kind === BREAKFAST ? L.perPersonPerMorning : projected.priceUnitLabel),
      ...(included ? { included: true } : {}),
      ...(sold.includedLeft !== null ? { includedLeft: sold.includedLeft } : {}),
      ...(freeLabel ? { freeLeftLabel: freeLabel } : {}),
      maxQuantity: quantityBoundOf(sold, context.stay),
      ...(countOf(kind, row, context.stay, sold.personsLeft ?? null) ? { count: countOf(kind, row, context.stay, sold.personsLeft ?? null) } : {}),
      needsStaff: kind !== 'resource' && Number(item.needsStaff) === 1,
      ...(sold.hourly ? { scheduling: 'hourly', ...equipmentFieldOf(row, lang, context.stay, context.options) } : {}),
      ...(unavailable ? { unavailableReason: unavailable } : {}),
      ...(stockView ? { stock: stockView } : {}),
      ...(kind === BREAKFAST ? breakfastFields(sold, context) : {}),
    };
  }

  /**
   * Rule 26 — grouped by the option category, in the core's category order (French collation), items by
   * the plugin's `sortOrder` then title; hourly resources in « Bien-être », the rest last. Empty
   * categories never exist: a category is made of the items it holds.
   */
  function categoriesOf(sold, context) {
    const entries = sold.map((s) => ({
      sold: s,
      title: s.row.title || s.row.name,
      category: s.kind === 'resource' ? (s.hourly ? WELLNESS : '') : s.row.category,
    }));
    const { ungrouped, groups } = groupOptionsByCategory(entries);
    const bySortOrder = (list) => list.slice().sort((a, b) => (a.sold.item.sortOrder ?? Infinity) - (b.sold.item.sortOrder ?? Infinity));
    const label = (category) => {
      const translated = context.translate.category(category);
      return category === WELLNESS && translated === WELLNESS ? context.L.wellness : translated;
    };
    return [
      ...groups.map((g) => ({ name: label(g.category), entries: g.options })),
      ...(ungrouped.length ? [{ name: context.L.other, entries: ungrouped }] : []),
    ].map(({ name, entries: list }) => ({ name, items: bySortOrder(list).map((e) => itemView(e.sold, context)) }));
  }

  // The guest app never schedules hours itself: without the scheduler of `hourly-resources`, no bath.
  const hourlyOffered = (row) => isOffered(row) && Boolean(scheduler());

  // Composed-stay-guest-lifecycle rule 4 — a stay-wide article is shown, quoted and billed at the stay-wide price, never at the lead's own.
  function stayWidePriced(catalogue, stay) {
    if (stay.demo || !Number(stay.id) || !composedNameOf(stay)) return catalogue;
    const prices = sdk.coreModule('arrivalTimeChange').stayWidePrices(stay.id);
    return { ...catalogue, options: catalogue.options.map((o) => (prices[Number(o.id)] != null ? { ...o, price: prices[Number(o.id)] } : o)) };
  }

  /**
   * Rule 115 / specs/sas/sas-cleaning-platform-price.md rules 1, 7 — what the core says of the stay's cleaning: the price its platform bills
   * (the engine's own, shown as the order will charge it) and whether the stay already has one (catalogue line, custom line, default offered).
   */
  function cleaningPriced(catalogue, stay) {
    if (stay.demo || !Number(stay.id)) return catalogue;
    const core = sdk.coreModule('reservationsModel');
    const price = core.getStayCleaningPrice(Number(stay.id));
    return {
      ...catalogue,
      cleaningTaken: core.isCleaningSoldForReservation(Number(stay.id)),
      // Every cleaning article of the lodging, as the engine prices them.
      options: price === null ? catalogue.options : catalogue.options.map((o) => (o.autoOptionType === 'cleaning' ? { ...o, price } : o)),
    };
  }

  /** Rules 23, 25 — the items the stay's lodging sells, with what the stay already received. */
  function soldFor({ stay, lodging }) {
    const extras = stay.demo ? demoExtras(stay) : stayLines().ofStay(stay.id);
    const catalogue = cleaningPriced(stayWidePriced(items().catalogueFor(lodging.propertyId), stay), stay);
    const consumed = stayConsumption({
      optionLines: extras.optionLines,
      resourceLines: extras.resourceLines,
      orderedLines: stay.demo ? [] : orders().orderedLines(stay.id),
    });
    const sold = shopItems({
      ...catalogue,
      stay: {
        isDirectBooking: isDirectChannel(extras.platform),
        grantedFreeUnitsByOption: extras.grantedFreeUnitsByOption,
        optionLines: extras.optionLines,
        cleaningTaken: Boolean(catalogue.cleaningTaken),
        // Composed-stay-guest-lifecycle rule 5 — the lead's free units and the stay-wide ones, under the keys the composed snapshot writes.
        composedLead: composedNameOf(stay) ? Number(stay.propertyId) : null,
        ...consumed,
      },
      hourlyOffered,
    });
    return { sold: sold.map((s) => withPersonsLeft(s, stay, extras)), extras, catalogue };
  }

  /** The persons a per-person bath-linen article can still serve: the ceiling less what the stay's own lines of it serve (a line with no count follows the party). */
  function withPersonsLeft(entry, stay, extras) {
    const { row } = entry;
    if (entry.kind !== 'option' || Number(row.countsAsBathrobe || 0) === 1 || row.autoOptionType !== 'bathroom_linen' || row.priceType !== 'per_person') return entry;
    const party = (Number(stay.adults) || 0) + (Number(stay.teens) || 0) + (Number(stay.children) || 0);
    const served = (extras.optionLines || []).filter((l) => Number(l.optionId) === Number(row.id))
      .reduce((sum, l) => sum + (l.cardPersons != null ? Number(l.cardPersons) : party), 0);
    return { ...entry, personsLeft: Math.max(0, Math.max(1, party, capacityOf(stay.propertyId)) - served) };
  }

  /**
   * Rule 18 — the items a lodging's shop sells (`kind:id`), whatever a stay already received: a booklet button
   * to an item is shown only while the item is sold there.
   */
  function soldKeysOf(propertyId) {
    const sold = shopItems({
      ...items().catalogueFor(propertyId),
      stay: { isDirectBooking: false, grantedFreeUnitsByOption: {}, optionLines: [], ...stayConsumption({}) },
      hourlyOffered,
    });
    return new Set(sold.map((s) => `${s.kind}:${Number(s.row.id)}`));
  }

  const scheduleOf = (lodging, at) => serviceHours().scheduleFor(lodging.propertyId, { from: parisDate(at) });

  function read(req, res) {
    const { stay, lodging } = req.guest;
    const lang = languageOf(req, stay);
    const L = LABELS[lang];
    const { sold: soldAll, extras, catalogue } = soldFor(req.guest);
    // specs/sas/sas-cleaning-platform-price.md rule 7 — a stay that has its cleaning is not offered one (an order of it still answers « Déjà prévu »).
    const sold = soldAll.filter((s) => !s.alreadyTaken);
    const at = now();
    const today = parisDate(at);
    const collection = collectionOf(stay);
    const state = shopState(collection);
    const schedule = scheduleOf(lodging, at);
    const { arrivalLabel, ...service } = serviceState({ now: at, stay, schedule, lang });
    return publicHttp.ok(res, {
      open: state.open,
      ...(state.closedReason ? { closedReason: L[state.closedReason] } : {}),
      orderCollection: collection,
      noteLabel: collection === 'arrival' ? L.payOnArrival : L.addToBill,
      service,
      ...(arrivalLabel ? { preArrivalBanner: arrivalLabel } : {}),
      canPayCard: state.open && Boolean(paymentProviders.active()),
      canPayNote: state.open,
      categories: categoriesOf(sold, {
        lang, translate: translator(lang), L, mediaPaths: catalogue.mediaPaths, options: catalogue.options, stay, extras, today, time: parisClock.format(at), schedule, at,
        stocks: stock().states(at, stay.startDate),
        closed: service.closed,
      }),
    });
  }

  const minutesOf = (time) => {
    const [h, m] = String(time || '').split(':').map(Number);
    return h * 60 + m;
  };

  /**
   * Rule 82 — the hours the stay already holds on a resource and has not placed on a slot: sold at booking or offered,
   * `quantity` minus the hours of its sessions. These hours are placed first, at no charge.
   */
  function includedHoursLeft(extras, resourceId) {
    const line = (extras.resourceLines || []).find((l) => Number(l.resourceId) === Number(resourceId));
    if (!line) return 0;
    const placed = (Array.isArray(line.sessions) ? line.sessions : [])
      .reduce((sum, x) => sum + Math.max(0, minutesOf(x.end) - minutesOf(x.start)), 0) / 60;
    return Math.max(0, roundMoney(Number(line.quantity || 0) - placed));
  }

  /**
   * The one reading of what a stay includes of a bath, for the home, the shop and the picker: `{ total, placed }` in hours — the hours its lines hold plus the offered
   * minutes no line carries yet, and how many of them sessions already use. `total - placed` is what is left to place, whichever screen says it.
   */
  function includedStateOf(sold, extras) {
    const resourceId = Number(sold.row.id);
    const lines = (extras.resourceLines || []).filter((l) => Number(l.resourceId) === resourceId);
    const held = lines.reduce((sum, l) => sum + Number(l.quantity || 0), 0);
    const placedHours = lines.reduce((sum, l) => sum + (Array.isArray(l.sessions) ? l.sessions : [])
      .reduce((m, x) => m + Math.max(0, minutesOf(x.end) - minutesOf(x.start)), 0) / 60, 0);
    return { total: roundMoney(held + (sold.freeMinutes ? sold.freeMinutes.left / 60 : 0)), placed: roundMoney(Math.min(held, placedHours)) };
  }

  /**
   * Guest-app rules 82, 114 (loop r2 R2-10) — the offered minutes of the resource the stay's lines took and that no stored session of theirs holds: the
   * stored sessions take the offered minutes first, so only the rest sits in the hours the stay holds unplaced, in front of an order's first block.
   */
  function freeUsedMinutes(sold, resourceId, extras) {
    const item = (sold || []).find((s) => s.kind === 'resource' && Number(s.row.id) === Number(resourceId));
    const free = item && item.freeMinutes;
    const used = free ? Math.max(0, Number(free.granted || 0) - Number(free.left || 0)) : 0;
    const line = ((extras && extras.resourceLines) || []).find((l) => Number(l.resourceId) === Number(resourceId));
    const stored = (line && Array.isArray(line.sessions) ? line.sessions : [])
      .reduce((sum, x) => sum + Math.max(0, minutesOf(x.end) - minutesOf(x.start)), 0);
    return Math.max(0, used - stored);
  }

  /**
   * Rule 84 — what one slot costs this stay, now, picked alone: the hours of the stay first, then the free minutes, then the
   * lodging's price; the evening supplement is named where it applies. Several picks are priced by the quote.
   */
  function slotPriceLabel(slot, { sold, hoursLeft, L, lang }) {
    const minutes = minutesOf(slot.end) - minutesOf(slot.start);
    const extra = slot.supplement > 0 ? ` · ${L.eveningExtra(priceLabel(slot.supplement, lang))}` : '';
    if (sold.included) return L.included;
    if (hoursLeft * 60 >= minutes) return `${L.stayIncluded}${extra}`;
    const freeLeft = sold.freeMinutes ? sold.freeMinutes.left : 0;
    if (freeLeft >= minutes) return `${L.offered}${extra}`;
    return slot.band === 'evening' ? `${priceLabel(slot.price, lang)} · ${L.eveningRate}` : priceLabel(slot.price, lang);
  }

  /** Rule 78 — the bath's opening as the thin bar of a day: `[{ from, to, open }]`, closed hours greyed. */
  function openingBands(day, opening) {
    if (day.closed) return [{ from: '00:00', to: '24:00', open: false }];
    return [
      { from: '00:00', to: opening.from, open: false },
      { from: opening.from, to: opening.to, open: true },
      { from: opening.to, to: '24:00', open: false },
    ].filter((band) => minutesOf(band.from) < (band.to === '24:00' ? 1440 : minutesOf(band.to)));
  }

  /**
   * Rules 28-31, 78-80, 82, 84 — the slots the guest can book on an hourly resource, by day: EVERY day of the stay (a day
   * with no bookable slot is `available: false` with its reason), none outside it; only `free` and `evening` slots are
   * drawn (§6.4). The scheduler judges the stay's presence, the bath's own hours, the other uses of the bath and the
   * heat-up counted from now (`heatFrom`) and the resource's booking horizon (rule 51 of the gift-voucher campaigns spec: a slot past it reads closed); a slot that needs the resource lit from cold is bookable only when its ignition
   * falls in the service hours.
   */
  function slots(req, res) {
    const { stay, lodging } = req.guest;
    const resourceId = positiveId(req.params.id);
    const { from, to } = req.query;
    if (!Number.isInteger(resourceId) || resourceId <= 0) return fail(res, refusal(400, 'INVALID_INPUT', 'invalidId'));
    if ([from, to].some((d) => d !== undefined && !isRealIsoDay(d))) return fail(res, refusal(400, 'INVALID_INPUT', 'invalidDate'));
    const lang = languageOf(req, stay);
    const L = LABELS[lang];
    const at = now();
    const { sold: items, extras } = soldFor(req.guest);
    const sold = items.find((s) => s.kind === 'resource' && s.hourly && Number(s.row.id) === resourceId);
    // Rule 102 — a shop that does not take orders offers no slot: the picker reads the same judge as the shop's own state.
    const state = shopState(collectionOf(stay));
    if (sold && !state.open) return publicHttp.ok(res, { open: false, closedReason: L[state.closedReason], days: [] });
    const found = sold && scheduler().slotsForStay({
      resourceId, propertyId: lodging.propertyId, stay, now: at, heatFrom: at, customerChannel: true, canIgnite: ignitionInHours(scheduleOf(lodging, at)),
    });
    if (!found) return fail(res, refusal(404, 'ITEM_NOT_FOUND', 'itemNotFound'));
    const included = includedStateOf(sold, extras);
    const hoursLeft = includedHoursLeft(extras, resourceId);
    // One wording per state: hours the stay still has to place are told by `includedLabel`, never also as « déjà utilisée ».
    const freeLabel = sold.included || (hoursLeft > 0 && !(sold.freeMinutes && sold.freeMinutes.left > 0)) ? null : freeLeftLabel(sold, L, lang);
    const opening = found.opening || { from: '00:00', to: '24:00' };
    // Rules 2-5 of specs/guest-app/guest-app-feedback-4-14.md — the guest's own sessions ride on their day, and the server says which day the calendar opens on.
    const own = bathPlan.ownByDay(extras.resourceLines, resourceId, at, lang);
    return publicHttp.ok(res, {
      open: true,
      openOn: bathPlan.openingDay(found.days.map((day) => day.date), parisDate(at)),
      // The last day the resource is offered (specs/gift-vouchers/gift-voucher-campaigns.md rule 51): the picker greys out the days after it.
      horizonUntil: found.horizonUntil,
      freeMinutesLeft: sold.freeMinutes ? sold.freeMinutes.left : 0,
      ...(freeLabel ? { freeLabel } : {}),
      includedHoursLeft: hoursLeft,
      included,
      ...(hoursLeft > 0 ? { includedLabel: L.includedHours(hoursLabel(Math.round(hoursLeft * 60))) } : {}),
      days: found.days
        .filter((day) => (from === undefined || day.date >= from) && (to === undefined || day.date <= to))
        .map((day) => {
          const bookable = day.slots.filter((slot) => BOOKABLE.has(slot.state));
          return {
            date: day.date,
            label: morningLabel(day.date, lang),
            available: bookable.length > 0,
            own: own[day.date] || [],
            ...(bookable.length ? {} : { reasonLabel: day.closed || day.slots.every((slot) => ['closed', 'past'].includes(slot.state)) ? L.bathClosed : L.bathFull }),
            openingBands: openingBands(day, opening),
            slots: bookable.map((slot) => {
              const shown = slotPriceLabel(slot, { sold, hoursLeft, L, lang });
              // What the slot costs once the included hours are gone: sent only where it differs from what is shown (the picker tags « Offert » on the first hours only).
              const full = sold.included ? shown : (slot.band === 'evening' ? `${priceLabel(slot.price, lang)} · ${L.eveningRate}` : priceLabel(slot.price, lang));
              return {
                start: slot.start,
                end: slot.end,
                state: slot.state,
                band: slot.band,
                priceLabel: shown,
                ...(full !== shown ? { fullPriceLabel: full } : {}),
              };
            }),
          };
        }),
    });
  }

  /**
   * Rules 41-42 — the delivery times of a cart: the lead is the longest `leadMinutes` of its staff-prepared
   * items. A cart without one needs no delivery time. Lines the shop does not sell are not read: the quote
   * judges the cart.
   */
  function deliverySlots(req, res) {
    const error = deliveryLinesError(req.body);
    if (error) return fail(res, refusal(400, 'INVALID_INPUT', error));
    const { stay, lodging } = req.guest;
    const lang = languageOf(req, stay);
    const wanted = new Set(req.body.lines.map((line) => `${line.kind}:${line.id}`));
    const sold = soldFor(req.guest).sold;
    const staffOptions = sold.filter((s) => isStaffItem(s) && wanted.has(`option:${Number(s.row.id)}`));
    // Rule 27bis — the breakfast keeps its own hour on its mornings, never the cart's delivery time: asked alone (its
    // sheet), it answers the times its own lead allows; beside other staff items, the cart's time is theirs only.
    const staffBreakfasts = sold.filter((s) => s.kind === BREAKFAST && Number(s.item.needsStaff) === 1
      && wanted.has(`${BREAKFAST}:${Number(s.row.id)}`));
    const staff = staffOptions.length ? staffOptions : staffBreakfasts;
    // Rule 41bis — delivered to the lodging or picked up: the picker asks its own question.
    const { mode } = fulfilment();
    const asked = { mode, question: deliveryQuestion(mode, lang) };
    if (!staff.length) return publicHttp.ok(res, { needed: false, asap: null, days: [], ...asked });
    const at = now();
    const schedule = scheduleOf(lodging, at);
    const service = serviceState({ now: at, stay, schedule, lang });
    // specs/pricing/hourly-absences.md rule 12ter — nothing to deliver from a closed shop.
    if (service.closed) return publicHttp.ok(res, { needed: false, asap: null, days: [], ...asked });
    const leadMinutes = Math.max(...staff.map((s) => Number(s.item.leadMinutes) || 0));
    return publicHttp.ok(res, {
      needed: true,
      ...asked,
      ...deliveryPicker({ now: at, stay, leadMinutes, schedule, lang }),
      ...(service.bannerLabel ? { bannerLabel: service.bannerLabel } : {}),
    });
  }

  /** The bookable days of an hourly resource for the stay, judged from now — what the picker and the blocks read. */
  function bookableDays(guest, resourceId, at) {
    const { stay, lodging } = guest;
    const found = scheduler().slotsForStay({
      resourceId, propertyId: lodging.propertyId, stay, now: at, heatFrom: at, customerChannel: true, canIgnite: ignitionInHours(scheduleOf(lodging, at)),
    });
    if (!found) return null;
    return found.days.map((day) => ({ date: day.date, slots: day.slots.filter((slot) => BOOKABLE.has(slot.state)) }));
  }

  /** The hourly rates a stay reads off the planning's own prices: `{ day, evening }` per hour, evening 0 without an evening band. */
  function ratesOf(days) {
    const perHour = (slot) => Number(slot.price || 0) / Math.max(1 / 60, (minutesOf(slot.end) - minutesOf(slot.start)) / 60);
    const slots = days.flatMap((d) => d.slots);
    const day = slots.find((slot) => slot.band !== 'evening');
    // A slot that only reaches into the evening is priced across both bands: the evening rate is read on one wholly inside it.
    const evening = slots.filter((slot) => slot.band === 'evening').sort((a, b) => minutesOf(b.start) - minutesOf(a.start))[0];
    return { day: day ? roundMoney(perHour(day)) : 0, evening: evening ? roundMoney(perHour(evening)) : 0 };
  }

  /** A resource's name in the guest's language, as the shop shows it. */
  const resourceNameOf = (row, lang) => {
    const tr = typeof translator === 'function' ? translator(lang) : null;
    return (tr && typeof tr.resourceName === 'function' && tr.resourceName(Number(row.id), row.name)) || row.name;
  };

  /**
   * specs/guest-app/guest-app-bath-home-scheduling.md rules 1-5 — the home's bath cards, one per hourly resource the stay's shop sells while
   * it takes orders: what the stay owns and has not placed (the hours it holds, then the offered minutes), its sessions to come, or
   * the offer when a slot is still bookable.
   */
  function bathCards(guest, at, lang = 'fr') {
    if (!scheduler()) return [];
    const { stay } = guest;
    if (!shopState(collectionOf(stay)).open) return [];
    const { sold, extras } = soldFor(guest);
    const nowIso = (toParisIso(at) || '').slice(0, 16);
    const today = parisDate(at);
    return sold.filter((s) => s.kind === 'resource' && s.hourly && !s.included).map((s) => {
      const resourceId = Number(s.row.id);
      const days = bookableDays(guest, resourceId, at) || [];
      const owned = bathPlan.ownedOf({ freeMinutesLeft: s.freeMinutes ? s.freeMinutes.left : 0, heldHours: includedHoursLeft(extras, resourceId) });
      const card = bathPlan.cardView({
        resource: { id: resourceId, name: resourceNameOf(s.row, lang) },
        owned,
        upcoming: bathPlan.upcomingSessions(extras.resourceLines, resourceId, nowIso),
        bookable: days.some((d) => d.slots.length),
        maxQuantity: Number(s.item.maxQuantity),
        heatUpMinutes: s.row.heatUpMinutes,
        noticeHours: s.row.bookingNoticeHours,
        firstSlotToday: ((days.find((d) => d.date === today) || { slots: [] }).slots.map((slot) => slot.start).sort()[0]) || null,
        rates: ratesOf(days),
        priceLabel: (amount) => priceLabel(amount, lang),
        sessionLabel: (session) => sessionLabel(session, lang),
        lang,
      });
      return card && { ...card, included: includedStateOf(s, extras) };
    }).filter(Boolean);
  }

  /**
   * Rule 10 — `GET /shop/resources/:id/blocks?hours=N`: per day, the starts of one session of N consecutive hours the guest can
   * book. Candidates chain the bookable slots; each is then judged whole by the scheduler (heat-up from now, turnover).
   */
  function blocks(req, res) {
    const { stay, lodging } = req.guest;
    const resourceId = positiveId(req.params.id);
    const hours = Number(req.query.hours);
    if (!Number.isInteger(resourceId) || resourceId <= 0) return fail(res, refusal(400, 'INVALID_INPUT', 'invalidId'));
    if (!Number.isInteger(hours) || hours < 2 || hours > 12) return fail(res, refusal(400, 'INVALID_INPUT', 'invalidQuantity'));
    const lang = languageOf(req, stay);
    const L = LABELS[lang];
    const at = now();
    const sold = soldFor(req.guest).sold.find((s) => s.kind === 'resource' && s.hourly && Number(s.row.id) === resourceId);
    if (!sold) return fail(res, refusal(404, 'ITEM_NOT_FOUND', 'itemNotFound'));
    const state = shopState(collectionOf(stay));
    if (!state.open) return publicHttp.ok(res, { open: false, closedReason: L[state.closedReason], days: [] });
    const days = bookableDays(req.guest, resourceId, at);
    if (!days) return fail(res, refusal(404, 'ITEM_NOT_FOUND', 'itemNotFound'));
    const own = bathPlan.ownByDay(soldFor(req.guest).extras.resourceLines, resourceId, at, lang);
    const canIgnite = ignitionInHours(scheduleOf(lodging, at));
    const judged = bathPlan.consecutiveBlocks(days, hours).map((day) => ({
      date: day.date,
      label: morningLabel(day.date, lang),
      starts: day.starts.filter((block) => {
        const verdict = scheduler().validateSessions({
          resourceId, propertyId: lodging.propertyId, stay, sessions: [{ date: day.date, start: block.start, end: block.end }], now: at, heatFrom: at, customerChannel: true, canIgnite,
        });
        return Boolean(verdict && verdict.ok);
      }),
    })).filter((day) => day.starts.length);
    // Rules 2-3 of specs/guest-app/guest-app-feedback-4-14.md — a day carries the guest's own sessions, and a day that holds one stays in the list even
    // with no start left to offer: its chip carries the mark. Rule 5 — the server says which day the calendar opens on.
    const offered = new Map(judged.map((day) => [day.date, day]));
    const openOn = bathPlan.openingDay(days.map((day) => day.date), parisDate(at));
    const listed = days.map((day) => ({
      date: day.date, label: morningLabel(day.date, lang), starts: offered.has(day.date) ? offered.get(day.date).starts : [], own: own[day.date] || [],
    })).filter((day) => day.starts.length || day.own.length || (day.date === openOn && judged.length));
    return publicHttp.ok(res, { open: true, hours, openOn, days: listed, anyStart: judged.length > 0 });
  }

  /**
   * Rule 23 — `GET /shop/resources/:id/move-check`: may the guest still ask for a session of this bath to be moved? The app asks before it opens
   * the change of time, and shows the sentence when the answer is no (guest-bath-session-move rule 4: only a started session is out of reach; the server judges the move either way).
   */
  function moveCheck(req, res) {
    const { stay } = req.guest;
    const resourceId = positiveId(req.params.id);
    if (!Number.isInteger(resourceId) || resourceId <= 0) return fail(res, refusal(400, 'INVALID_INPUT', 'invalidId'));
    const { sold: items, extras } = soldFor(req.guest);
    const sold = items.find((s) => s.kind === 'resource' && s.hourly && Number(s.row.id) === resourceId);
    if (!sold) return fail(res, refusal(404, 'ITEM_NOT_FOUND', 'itemNotFound'));
    const can = bathPlan.movable({ resourceLines: extras.resourceLines, resourceId, now: now() });
    return publicHttp.ok(res, { movable: can, message: can ? null : LABELS[languageOf(req, stay)].moveLocked });
  }

  return {
    read, slots, blocks, moveCheck, bathCards, deliverySlots, soldKeysOf, soldFor, equipmentSoldBy, equipmentTitle, quantityBoundOf, scheduleOf, collectionOf, includedHoursLeft, freeUsedMinutes,
  };
}

module.exports = {
  LABELS, buildShopController, isStaffItem, morningLabel, priceLabel, shopState,
};
