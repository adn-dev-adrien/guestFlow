/**
 * Orders (specs/guest-app/guest-app.md rules 25, 29-38quater, 41-44): the quote, the order, its card payment, its follow-up.
 *
 * Every amount is the core's own sale service (`extraSale.quote` plays the sale without writing it, `extraSale.sell` writes it,
 * `pricing-components.md` rules 27-30): the quote, the order and the lines written on the fiche cannot disagree (rule 24). What
 * the plugin judges is what only it knows — what the lodging's shop sells, the 0 € allowance of the stay, the hourly slots read
 * from the resource planning (rule 29), the breakfast mornings and the delivery times of the service hours (rules 27bis, 41).
 *
 *   POST /orders/quote    { lines, deliverAt? }                     → the priced lines, the total
 *   POST /orders          { lines, deliverAt?, payment, returnPath? } → note / 0 €: on the fiche at once; card: a link
 *                         (`Idempotency-Key` header: a replay within the session answers the first order again)
 *   GET  /orders · /orders/:id · POST /orders/:id/abandon
 *
 * Rules 37-38 of specs/gift-vouchers/gift-voucher-campaigns.md — a cart holding a bath owes the terms of the `resource` activity once per published version
 * and per stay: the quote says which (`termsRequired`), the order carries `acceptedTerms: [{ activity, versionId }]` and is refused with
 * `TERMS_NOT_ACCEPTED` / `TERMS_OUTDATED` without it; an activity with nothing published asks nothing.
 *
 * `paid(event)` is the order's side of a paid card link (`ctx.paymentBasket`): its lines are sold, already paid, when its slots are
 * still free and its price has not risen, else `paid_conflict` and a refund obligation of origin `orderConflict` (rules 35-36, 85).
 */

const sdk = require('../../sdk');
const { parisDate } = require('../currentStay');
const { remainingMornings } = require('../sellable');
const { deliveryAfterPayment: deliveryMoment, deliveryTimes, ignitionInHours, outsideStay, absenceNotice, breakfastServed } = require('../serviceHours');
const { languageOf } = require('../language');
const { fail: failGuest, refusal } = require('../refusals');
const { isStaffItem, shopState } = require('./shopController');
const labels = require('../orderLabels');
const { composedNameOf, stayLodgingName } = require('../stayNaming');
const { isInProgress } = require('../orderProgress');
const { outOfStockOf } = require('../stock');
const { isArrivalOrder, isPartyOrder } = require('../models/ordersModel');

const publicHttp = sdk.coreModule('publicHttp');
const { hoursLabel: minutesLabel } = sdk.coreModule('publicCatalogProjection');
const { roundMoney } = sdk.coreModule('money');
const { isRealIsoDay } = sdk.coreModule('stayDates');
const { toParisIso, wallClockToDate } = sdk.coreModule('stayWindow');
const paymentProviders = sdk.coreModule('paymentProviders');
const { notHonoured, partlyOwed } = sdk.coreModule('basketRefundOutcome');
const breakfastComposition = sdk.coreModule('breakfastComposition');
const termsModel = sdk.coreModule('termsModel');
const termsActivities = sdk.coreModule('termsActivities');
const { acceptTerms } = require('./guestTerms');
const { isObject, positiveInt } = require('./inputShape');

const MAX_LINES = 20;
const MAX_SESSIONS = 20;
const MAX_MORNINGS = 31;
const HOLD_MS = 30 * 60 * 1000;
// §4.3 — the return page polls its order: the provider is read for one link at most this often.
const REFRESH_MS = 10 * 1000;
// §4.3 — a double tap sends the same key twice: the second answers the first order.
const CLIENT_KEY = /^[A-Za-z0-9._:-]{8,100}$/;
// Rules 34-35, 46 — the guest app's basket source, and the words the fiche's history and ledger use for its orders.
const ORDER_SOURCE = 'guestOrder';
const ORDER_SALE_SOURCE = 'shop';
const ORDER_REFUND_LABELS = Object.freeze({ refundOne: 'Commande client à rembourser', refundMany: 'Commandes clients à rembourser' });
const historyOf = (orderId, { paid = false } = {}) => ({
  field: ORDER_SOURCE, label: 'Commande client', from: null, to: `Commande client #${Number(orderId)}${paid ? ' — payée par carte' : ''}`,
});
const KINDS = Object.freeze(['option', 'breakfast', 'resource']);
const PAYMENTS = Object.freeze(['card', 'note', 'none']);
// Rule 37 — the activity of the hourly resources (declared by hourly-resources): what an hourly line in the cart makes the guest accept.
const HOURLY_ACTIVITY = 'resource';
const MAX_ACCEPTED_TERMS = 5;
// Rule 21 of specs/resources/per-person-equipment.md — the count of equipment a session carries; the resource's own maximum is judged against the stay (below).
const MAX_EQUIPMENT = 100;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
// Rules 30, 80 — a session the picker would not offer: `taken` is `SLOT_TAKEN`, every other reason `SLOT_UNAVAILABLE`.
const SLOT_REASONS = new Set(['taken', 'past', 'outside', 'heating', 'staff', 'closed', 'duration']);

const invalid = (key, params) => refusal(400, 'INVALID_INPUT', key, params);
// specs/sas/arrival-sas-rework.md rule 26 — a group above the number of breakfasts ordered is refused, whatever the app's stepper allowed.
const compositionRefused = () => refusal(422, 'BREAKFAST_COMPOSITION_INVALID', 'breakfastComposition');
const limit = (key, params) => refusal(400, 'ORDER_LIMIT', key, params);

const keyOf = (line) => `${line.kind === 'resource' ? 'res' : 'opt'}:${Number(line.id)}`;

/** The most equipment per session the resource takes (its people maximum, 20 when none): what a count above is refused as. */
function equipmentCapOf(resourceId) {
  const row = sdk.coreModule('database').prepare('SELECT sessionMaxPeople FROM read_resources WHERE id = ?').get(Number(resourceId));
  return row && Number(row.sessionMaxPeople) > 0 ? Number(row.sessionMaxPeople) : 20;
}

function sessionError(s) {
  if (!isObject(s) || Object.keys(s).some((k) => !['date', 'start', 'end', 'equipment'].includes(k))) return 'invalidSlot';
  if (s.equipment !== undefined && !(Number.isInteger(s.equipment) && s.equipment >= 0 && s.equipment <= MAX_EQUIPMENT)) return 'invalidEquipment';
  if (!isRealIsoDay(s.date) || !HHMM.test(String(s.start)) || !HHMM.test(String(s.end)) || s.start >= s.end) return 'invalidSlot';
  return null;
}

function lineError(line) {
  if (!isObject(line) || !KINDS.includes(line.kind) || !positiveInt(line.id)) return invalid('invalidLine');
  if (line.kind === 'breakfast') {
    if (Object.keys(line).some((k) => !['kind', 'id', 'mornings', 'time', 'persons', 'composition'].includes(k))) return invalid('invalidLine');
    if (!Array.isArray(line.mornings) || !line.mornings.length || line.mornings.length > MAX_MORNINGS
      || line.mornings.some((d) => !isRealIsoDay(d)) || new Set(line.mornings).size !== line.mornings.length) return invalid('invalidMornings');
    if (!HHMM.test(String(line.time))) return invalid('invalidTime');
    if (!positiveInt(line.persons) || line.persons > 50) return invalid('invalidPersons');
    if (line.composition !== undefined && breakfastComposition.compositionError(breakfastComposition.readComposition(line.composition), line.persons)) return compositionRefused();
    return null;
  }
  if (Object.keys(line).some((k) => !['kind', 'id', 'quantity', 'sessions'].includes(k))) return invalid('invalidLine');
  if (line.sessions !== undefined) {
    if (line.kind !== 'resource' || !Array.isArray(line.sessions) || !line.sessions.length) return invalid('invalidLine');
    if (line.sessions.length > MAX_SESSIONS) return limit('maxSessions', { max: MAX_SESSIONS });
    const bad = line.sessions.map(sessionError).find(Boolean);
    if (bad) return invalid(bad);
    return line.quantity === undefined ? null : invalid('slotNoQuantity');
  }
  if (!Number.isInteger(line.quantity) || line.quantity < 1) return invalid('invalidQuantity');
  return null;
}

const acceptedTermsValid = (list) => Array.isArray(list) && list.length <= MAX_ACCEPTED_TERMS
  && list.every((t) => isObject(t) && typeof t.activity === 'string' && positiveInt(t.versionId) && Object.keys(t).length === 2);

/** The request's shape, judged before anything reads it: a refusal `{ status, code, key, params }` or null. */
function orderInputError(body, { withPayment }) {
  const allowed = withPayment ? ['lines', 'deliverAt', 'payment', 'returnPath', 'acceptedTerms'] : ['lines', 'deliverAt'];
  if (!isObject(body) || Object.keys(body).some((k) => !allowed.includes(k))) return invalid('invalidRequest');
  if (!Array.isArray(body.lines) || !body.lines.length) return invalid('emptyCart');
  if (body.lines.length > MAX_LINES) return limit('maxLines', { max: MAX_LINES });
  const bad = body.lines.map(lineError).find(Boolean);
  if (bad) return bad;
  if (new Set(body.lines.map(keyOf)).size !== body.lines.length) return invalid('duplicateLine');
  if (body.deliverAt !== undefined && body.deliverAt !== null
    && (typeof body.deliverAt !== 'string' || body.deliverAt.length > 40 || !Number.isFinite(Date.parse(body.deliverAt)))) return invalid('invalidDeliverAt');
  if (withPayment && !PAYMENTS.includes(body.payment)) return invalid('invalidPayment');
  if (withPayment && body.acceptedTerms !== undefined && !acceptedTermsValid(body.acceptedTerms)) return invalid('invalidRequest');
  if (withPayment && body.returnPath !== undefined && (typeof body.returnPath !== 'string' || body.returnPath.length > 200)) return invalid('invalidRequest');
  return null;
}

const minutesOf = (time) => {
  const [h, m] = String(time || '').split(':').map(Number);
  return h * 60 + m;
};
const clockOf = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const sessionsHours = (sessions) => sessions.reduce((sum, s) => sum + Math.max(0, minutesOf(s.end) - minutesOf(s.start)), 0) / 60;


function buildOrdersController({
  db, orders, stays, lodgings, shop, scheduler, serviceHours, sale, payments, push, maxOrderTotal, guestHost, now,
  stock, alertStock = () => {}, fulfilment = () => ({ mode: 'delivery', place: null }), translator = null,
  demoPricing = null, demoOrders = () => null, arrivalTime = () => null, party = () => null,
}) {
  /**
   * Rule 61 — the article's title in the request's language, as the shop shows it: the quote's labels and the
   * refusals naming it. The order stores the French catalogue title (stay-link notes).
   */
  function shownTitleOf(item, lang) {
    const french = item.row.title || item.row.name;
    const tr = translator ? translator(lang) : null;
    if (!tr) return french;
    const id = Number(item.row.id);
    return (item.kind === 'resource' ? tr.resourceName(id, item.row.name) : tr.optionTitle(id, item.row.title)) || french;
  }

  /** Rule 37ter — the stay's counts brought to date in the commit's own transaction. → the articles that moved. */
  const countStock = (reservationId, at) => stock().reconcile(reservationId, parisDate(at));

  /** Rule 41 — the delivery times of the staff-prepared lines, as instants (ms) from `at`. */
  function deliveryInstants({ stay, lodging, leadMinutes, at }) {
    return deliveryTimes({ now: at, stay, leadMinutes, schedule: shop.scheduleOf(lodging, at) }).map((moment) => moment.at);
  }

  /**
   * Rules 23, 25, 27bis, 29, 31, 41 — each line against what the shop sells now: unavailable lines and sessions are
   * said, never dropped silently; what can be ordered goes to the engine. A thrown `{ status, code }` is a refusal
   * of the request itself (a quantity over `maxQuantity`).
   */
  function judge(guest, body, at, lang) {
    const { stay, lodging } = guest;
    const T = labels.textOf(lang);
    const { sold, extras, catalogue } = shop.soldFor(guest);
    const party = Math.max(1, Number(stay.adults || 0) + Number(stay.teens || 0) + Number(stay.children || 0));
    const today = parisDate(at);
    const clock = (toParisIso(at) || '').slice(11, 16);
    const canIgnite = ignitionInHours(shop.scheduleOf(lodging, at));
    const stocks = stock().states(at, stay.startDate);
    const judged = body.lines.map((asked) => {
      const item = sold.find((s) => s.kind === asked.kind && Number(s.row.id) === Number(asked.id));
      const base = {
        kind: asked.kind, id: Number(asked.id), title: item ? (item.row.title || item.row.name) : null, shownTitle: item ? shownTitleOf(item, lang) : null,
      };
      if (!item) return { ...base, asked, unavailable: true, unavailableReason: T.unavailable };
      if (item.alreadyTaken) return { ...base, asked, item, unavailable: true, unavailableReason: T.alreadyTaken };
      if (item.personsLeft === 0) return { ...base, asked, item, unavailable: true, unavailableReason: T.allServed };
      const maxQuantity = shop.quantityBoundOf(item, stay);
      if (asked.kind === 'breakfast') {
        if (asked.persons > party) throw invalid('personsOverParty');
        const possible = new Set(remainingMornings({
          startDate: stay.startDate, endDate: stay.endDate, today, time: clock, serviceTime: item.row.breakfastTime,
        }));
        const times = Number(item.item.needsStaff) === 1
          ? new Set(deliveryInstants({ stay, lodging, leadMinutes: item.item.leadMinutes, at }))
          : null;
        const served = breakfastServed(shop.scheduleOf(lodging, at));
        const fits = (date) => possible.has(date) && served(date, asked.time) && (!times || times.has(wallClockToDate(date, asked.time).getTime()));
        const mornings = asked.mornings.slice().sort();
        const off = mornings.filter((d) => !fits(d));
        return {
          ...base, asked, item, mornings: mornings.filter(fits), time: asked.time, persons: asked.persons,
          ...(asked.composition ? { composition: breakfastComposition.readComposition(asked.composition) } : {}),
          ...(off.length ? { unavailableMornings: off.map((date) => ({ date, reason: T.morningUnavailable })) } : {}),
          ...(off.length === mornings.length ? { unavailable: true, unavailableReason: T.morningUnavailable } : {}),
        };
      }
      if (item.hourly) {
        if (!asked.sessions) throw invalid('chooseSlot');
        const verdict = scheduler() && scheduler().validateSessions({
          resourceId: Number(asked.id), propertyId: lodging.propertyId, stay, sessions: asked.sessions, now: at, heatFrom: at, customerChannel: true, canIgnite,
        });
        if (!verdict) return { ...base, asked, item, unavailable: true, unavailableReason: T.unavailable };
        // A start before the check-in is not « passé »: it lies outside the stay (a crafted request, the day before).
        const checkIn = `${stay.startDate}T${stay.checkInTime || '15:00'}`;
        // specs/pricing/hourly-absences.md rule 9 — a slot an absence refuses is told exactly as a taken one.
        const reasonOf = (r) => {
          if (r.reason === 'absent') return 'taken';
          return r.reason === 'past' && `${r.date}T${r.start}` < checkIn ? 'outside' : r.reason;
        };
        const cap = equipmentCapOf(asked.id);
        if (asked.sessions.some((x) => Number(x.equipment) > cap)) throw invalid('invalidEquipment');
        // The lodging that does not sell the article bills nothing for it: a count is refused, never silently dropped.
        if (asked.sessions.some((x) => Number(x.equipment) > 0) && !shop.equipmentSoldBy(item.row, catalogue.options)) throw invalid('invalidEquipment');
        const equipmentOf = (r) => {
          const asked_ = asked.sessions.find((x) => x.date === r.date && x.start === r.start && x.end === r.end);
          return asked_ && Number(asked_.equipment) > 0
            ? { equipment: Number(asked_.equipment), equipmentLabel: shop.equipmentTitle(item.row, catalogue.options, lang) } : {};
        };
        const sessions = verdict.results.map((r) => ({
          date: r.date, start: r.start, end: r.end, ...equipmentOf(r), ...(r.ok ? {} : { unavailable: true, reason: reasonOf(r), reasonLabel: T.slot[reasonOf(r)] || T.unavailable }),
        }));
        const kept = sessions.filter((s) => !s.unavailable).map(({ date, start, end, equipment }) => ({ date, start, end, ...(equipment ? { equipment } : {}) }));
        const hours = sessionsHours(kept);
        if (item.included && hours > Number(item.includedLeft || 0)) return { ...base, asked, item, sessions, unavailable: true, unavailableReason: T.allowanceUsed };
        return {
          ...base, asked, item, sessions, kept, heldHours: shop.includedHoursLeft(extras, asked.id), freeUsedMinutes: shop.freeUsedMinutes(sold, asked.id, extras), ...(kept.length ? {} : { unavailable: true, unavailableReason: sessions[0].reasonLabel }),
        };
      }
      if (asked.sessions) throw invalid('notOnSlot');
      if (asked.quantity > maxQuantity) throw limit('maxQuantity', { max: maxQuantity, title: base.shownTitle });
      if (item.included && asked.quantity > Number(item.includedLeft || 0)) return { ...base, asked, item, quantity: asked.quantity, unavailable: true, unavailableReason: T.allowanceUsed };
      // Rule 37quater — never beyond what is left of a tracked article; the cart lowers the line to it.
      const stockState = stocks.get(`${asked.kind}:${Number(asked.id)}`);
      if (stockState && (stockState.out || asked.quantity > stockState.left)) {
        const outOfStock = outOfStockOf(stockState, lang);
        return {
          ...base, asked, item, quantity: asked.quantity, unavailable: true, unavailableReason: outOfStock.label, outOfStock,
        };
      }
      return { ...base, asked, item, quantity: asked.quantity };
    });
    const staff = judged.filter((l) => l.item && !l.unavailable && isStaffItem(l.item));
    const leadMinutes = staff.length ? Math.max(...staff.map((l) => Number(l.item.item.leadMinutes) || 0)) : 0;
    const needsDelivery = staff.length > 0;
    let deliverAt = null;
    let deliverAtValid = true;
    if (needsDelivery && body.deliverAt) {
      const ms = Date.parse(body.deliverAt);
      deliverAtValid = deliveryInstants({ stay, lodging, leadMinutes, at }).includes(ms);
      if (deliverAtValid) deliverAt = new Date(ms).toISOString();
    }
    return { lines: judged, needsDelivery, leadMinutes, deliverAt, deliverAtValid };
  }

  /**
   * Rules 27-28 — the composition of a breakfast sold is written like the arrival SAS writes it (hour, counts, bread, `breakfastComposedAt`), one per stay: the
   * last breakfast line of the order replaces the previous composition.
   */
  function writeComposition(stayId, lines) {
    const line = [...lines].reverse().find((l) => l.kind === 'breakfast' && l.composition);
    if (!line) return;
    sdk.coreModule('reservationsModel').writeBreakfastComposition(stayId, {
      time: line.time, ...line.composition, bread: breakfastComposition.breadFor(line.persons),
    });
  }

  /** The lines the engine prices and the fiche receives: the available part of each judged line. */
  const commitLines = (judged, propertyId) => judged.filter((l) => !l.unavailable).map((l) => {
    if (l.kind === 'breakfast') return { kind: 'breakfast', id: l.id, mornings: l.mornings, time: l.time, persons: l.persons };
    if (l.kept) return { kind: 'resource', id: l.id, title: l.title, sessions: l.kept, heldHours: l.heldHours, freeUsedMinutes: l.freeUsedMinutes, propertyId };
    return { kind: l.kind, id: l.id, quantity: l.quantity, ...(l.item && l.item.noFreeUnits ? { noFreeUnits: true } : {}) };
  });

  /**
   * Rule 82 — the sessions of a bath line cut at the hours the stay holds: `placed` (on the stay's line, selling nothing) and `rest` (sold as a line of its own).
   * `continuedAfter` = the paid minutes of the cut session before the cut, which the rest's ranks continue (loop r2 R2-10).
   */
  const splitBathLine = (line) => {
    const ordered = line.sessions.slice().sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`));
    let room = Math.max(0, Number(line.heldHours || 0));
    const placed = [];
    const rest = [];
    let continuedAfter = 0;
    // The offered minutes still unplaced sit in the held hours and go to the earliest sessions first.
    let offeredLeft = Math.max(0, Number(line.freeUsedMinutes || 0));
    ordered.forEach((s) => {
      const hours = sessionsHours([s]);
      if (hours <= room + 1e-9) { placed.push(s); room -= hours; offeredLeft = Math.max(0, offeredLeft - hours * 60); return; }
      // A session longer than the hours still held (one « à la suite » block): its first hours are placed on the stay's line, the rest is sold as a
      // line of its own (pricing-components rules 13, 85). The two halves touch: one continuous bath, no turnover between them.
      const heldMinutes = Math.floor(room) * 60;
      if (heldMinutes > 0) {
        const cut = clockOf(minutesOf(s.start) + heldMinutes);
        placed.push({ ...s, end: cut });
        rest.push({ ...s, start: cut });
        room -= heldMinutes / 60;
        // The rest continues the ranks of the paid minutes before the cut (loop r2 R2-10): its first hour is not a first hour. Only the offered minutes inside the held part of this session are no rank.
        continuedAfter = Math.max(0, heldMinutes - Math.min(offeredLeft, heldMinutes));
        return;
      }
      rest.push(s);
    });
    return { placed, rest, continuedAfter };
  };

  /**
   * The sale service's requests of a line: an article, its quantity (the hours of a bath), what the line names. A bath line whose
   * sessions fall inside hours the stay already holds is two requests (rule 82): the hours placed first, which sell nothing, and the sessions
   * beyond, sold; its evening supplement, when it owes one, is a third.
   */
  const requestsOf = (line) => {
    if (line.kind === 'breakfast') return [{ articleRef: `option:${line.id}`, quantity: line.mornings.length, mornings: line.mornings, time: line.time, persons: line.persons }];
    if (line.kind !== 'resource') return [{ articleRef: `option:${line.id}`, quantity: line.quantity, ...(line.noFreeUnits ? { noFreeUnits: true } : {}) }];
    const { placed, rest, continuedAfter } = splitBathLine(line);
    const out = [];
    if (placed.length) out.push({ articleRef: `resource:${line.id}`, quantity: sessionsHours(placed), sessions: placed, placeOnHeld: true });
    if (rest.length) out.push({ articleRef: `resource:${line.id}`, quantity: sessionsHours(rest), sessions: rest, ...(continuedAfter > 0 ? { rankAfterMinutes: continuedAfter } : {}) });
    // Rules 81-83 — the evening the offered or held hours owe, a line of the stay of its own (pricing-components rules 13, 25), decided once at the quote.
    // Loop t2 N-6 — the supplement names its bath by a stable key: a second one may be numbered « … (2) » (pricing-components rule 94).
    if (Number(line.supplement) > 0) {
      out.push({
        articleRef: 'custom', label: `${line.title} — supplément soirée`, amount: Number(line.supplement), quantity: 1, fulfilmentRef: `evening:resource:${line.id}`,
      });
    }
    return out;
  };

  /**
   * A core refusal of the fiche's save, in the words of the guest app. Persons beyond what the stay can still be
   * served (rule 55) name the article and what is left of it.
   */
  function engineRefusal(result, judged = null) {
    const body = result.body || {};
    const code = body.code;
    if (code === 'MID_STAY_EXTRAS_CLOSED' || code === 'STAY_SETTLED') return SHOP_CLOSED;
    if (code === 'PRICE_CHANGED') return refusal(409, 'PRICE_CHANGED', 'priceChanged');
    if (code === 'RESOURCE_SLOT_TAKEN' || code === 'SESSIONS_OVERLAP' || code === 'SLOT_TAKEN') return refusal(409, 'SLOT_TAKEN', 'slotJustTaken');
    if (code === 'ORDER_PERSONS_EXCEEDED') {
      const line = ((judged && judged.lines) || []).find((l) => keyOf(l) === body.key);
      const left = Math.max(0, Number(body.left) || 0);
      const title = (line && line.shownTitle) || '';
      if (line && line.kind === 'breakfast') return refusal(409, 'PERSONS_EXCEEDED', 'breakfastPersons', { left });
      return refusal(409, 'PERSONS_EXCEEDED', left > 0 ? 'personsLeft' : 'personsNone', { left, title });
    }
    return refusal(409, 'STAY_NOT_WRITABLE', 'stayNotWritable');
  }

  /** Demo mode rules 9, 10 — a demo stay is priced by the same sale service, on a stay written and rolled back for the quote. */
  const quoteSale = (stay, requests, options) => (stay.demo
    ? demoPricing.quote(stay, requests, options)
    : sale().quote(stay.id, requests, options));

  /**
   * Rules 24, 25 — the judged lines priced by the core's sale service, nothing written, on the stay as it is: an unpaid card order
   * reserves nothing (rule 35). → `{ lines, byKey, total }` or a refusal; `byKey` is what the sale adds per article (`opt:<id>`, `res:<id>`), in euros.
   */
  function price(stay, judged, at) {
    const lines = commitLines(judged.lines, stay.propertyId);
    if (!lines.length) return { lines: [], byKey: {}, total: 0 };
    let priced = quoteSale(stay, lines.flatMap(requestsOf), { now: at, source: ORDER_SALE_SOURCE, customerChannel: true });
    if (priced.status !== 200) return { refusal: engineRefusal(priced, judged) };
    const taken = (priced.refusals || []).find((r) => r.code === 'SLOT_TAKEN');
    if (taken) return { refusal: refusal(409, 'SLOT_TAKEN', 'slotJustTaken') };
    const keyed = (quoted) => {
      const owners = lines.flatMap((line) => requestsOf(line).map(() => keyOf(line)));
      const byKey = {};
      quoted.lines.forEach((answered, index) => {
        byKey[owners[index]] = Math.round(((byKey[owners[index]] || 0) * 100 + answered.totalCents)) / 100;
      });
      return byKey;
    };
    let byKey = keyed(priced);
    // Rules 81-83 — the evening supplement of the bath's sessions, decided once from what the line gains: the free minutes and the held hours are valued at
    // the day rate, so an offered evening hour owes the difference; the quote and the sale carry it as a line of their own.
    const provider = scheduler();
    const supplemented = provider && typeof provider.orderSupplement === 'function' ? lines.filter((l) => l.kind === 'resource') : [];
    supplemented.forEach((line) => {
      const covered = Number(line.heldHours || 0) + (judged.lines.find((j) => j.kind === 'resource' && j.id === line.id).item.freeMinutes || { left: 0 }).left / 60;
      const gainHours = Math.max(0, sessionsHours(line.sessions) - covered);
      const { placed, rest, continuedAfter } = splitBathLine(line);
      line.supplement = provider.orderSupplement({
        resourceId: line.id,
        propertyId: stay.propertyId,
        sessions: line.sessions,
        lineGain: { amount: byKey[keyOf(line)] || 0, hours: gainHours },
        split: {
          placed, rest, rankAfterMinutes: continuedAfter, freeLeftMinutes: Number((judged.lines.find((j) => j.kind === 'resource' && j.id === line.id).item.freeMinutes || { left: 0 }).left || 0), freeUsedMinutes: Number(line.freeUsedMinutes || 0),
        },
      });
      judged.lines.find((j) => j.kind === 'resource' && j.id === line.id).supplement = line.supplement;
    });
    if (supplemented.some((line) => line.supplement > 0)) {
      priced = quoteSale(stay, lines.flatMap(requestsOf), { now: at, source: ORDER_SALE_SOURCE, customerChannel: true });
      if (priced.status !== 200) return { refusal: engineRefusal(priced, judged) };
      byKey = keyed(priced);
    }
    return { lines, byKey, total: priced.totalCents / 100 };
  }

  const BREAKDOWN = Object.freeze({
    fr: { held: 'Comprise dans le séjour', offered: 'Offerte', evening: 'Supplément soirée', extra: 'En plus' },
    en: { held: 'Included in the stay', offered: 'Free', evening: 'Evening supplement', extra: 'Extra' },
  });

  /**
   * specs/guest-app/guest-app-bath-home-scheduling.md rule 15 — what a bath line's total is made of, read from what `price()` decided: the
   * hours the stay holds and the offered minutes cost nothing, the evening supplement is its own amount, the rest is the hours added.
   * Words only: the parts always add up to the line's total, never the other way round.
   */
  function breakdownOf(line, total, lang) {
    if (line.kind !== 'resource' || !line.kept || !line.kept.length || !line.item || line.item.included) return null;
    const W = BREAKDOWN[lang] || BREAKDOWN.fr;
    const hours = sessionsHours(line.kept);
    const held = Math.min(hours, Math.max(0, Number(line.heldHours || 0)));
    const offered = Math.min(hours - held, Math.max(0, Number((line.item.freeMinutes || { left: 0 }).left || 0)) / 60);
    const extra = Math.max(0, hours - held - offered);
    const supplement = Math.min(total, Math.max(0, Number(line.supplement || 0)));
    const extraAmount = roundMoney(total - supplement);
    const hoursText = (h) => minutesLabel(Math.round(h * 60));
    return [
      held > 0 ? { key: 'held', hours: held, label: `${W.held} · ${hoursText(held)}`, amount: 0, amountLabel: labels.priceLabel(0, lang) } : null,
      offered > 0 ? { key: 'offered', hours: offered, label: `${W.offered} · ${hoursText(offered)}`, amount: 0, amountLabel: labels.priceLabel(0, lang) } : null,
      supplement > 0 ? { key: 'evening', label: W.evening, amount: supplement, amountLabel: labels.priceLabel(supplement, lang) } : null,
      extra > 0 ? { key: 'extra', hours: extra, label: `${W.extra} · ${hoursText(extra)}`, amount: extraAmount, amountLabel: labels.priceLabel(extraAmount, lang) } : null,
    ].filter(Boolean);
  }

  /** Rule 32 — a priced line ready to render; the snapshot an order stores is the same object. */
  function lineView(line, byKey, lang) {
    const T = labels.textOf(lang);
    const total = line.unavailable ? 0 : Number(byKey[keyOf(line)] || 0);
    const view = {
      kind: line.kind,
      id: line.id,
      title: line.shownTitle || line.title,
      ...(line.quantity !== undefined ? { quantity: line.quantity } : {}),
      ...(line.sessions ? { sessions: line.sessions.map((s) => ({ ...s, label: labels.sessionLabel(s, lang) })) } : {}),
      ...(line.kind === 'breakfast' ? { mornings: line.mornings, time: line.time, persons: line.persons, ...(line.composition ? { composition: line.composition } : {}) } : {}),
      ...(line.unavailableMornings ? { unavailableMornings: line.unavailableMornings } : {}),
      unitPrice: line.item ? Number(line.item.included ? 0 : line.item.row.price || 0) : 0,
      total,
      totalLabel: line.item && line.item.included && total === 0 ? T.included : labels.priceLabel(total, lang),
      ...(line.unavailable ? { unavailable: true, unavailableReason: line.unavailableReason } : {}),
      ...(line.outOfStock ? { outOfStock: line.outOfStock } : {}),
    };
    const breakdown = line.unavailable ? null : breakdownOf(line, total, lang);
    if (breakdown) view.breakdown = breakdown;
    if (view.title) view.label = labels.lineLabel({ ...view, sessions: line.kept || line.sessions }, lang);
    return view;
  }

  /**
   * Rule 55 — a priced article the engine adds nothing for (no free unit or minute left to explain it: a line the
   * fiche offers, for one) would be delivered at 0 €: refused, never confirmed free. Rule 60 — the free units or
   * minutes left explain only what they cover: the line's quantity, or its hours. Rule 82 (and
   * specs/guest-app/guest-app-bath-home-scheduling.md rule 17) — the hours the stay already holds explain a 0 € bath session too.
   */
  const freeCovers = (line) => {
    const { freeUnits, freeMinutes } = line.item;
    if (freeUnits) return Number(line.quantity) <= Number(freeUnits.left || 0);
    if (line.kept) {
      const covered = Number(line.heldHours || 0) * 60 + Number((freeMinutes && freeMinutes.left) || 0);
      return sessionsHours(line.kept) * 60 <= covered + 1e-9;
    }
    return false;
  };
  const billable = (line) => Boolean(line.item) && !line.item.included && Number(line.item.row.price || 0) > 0 && !freeCovers(line);
  const unbilledLine = (judged, byKey) => judged.lines.find((l) => !l.unavailable && l.kind !== 'breakfast'
    && billable(l) && !(Number(byKey[keyOf(l)]) > 0));

  const termsDate = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric',
  });
  const termsDateEn = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric',
  });

  /**
   * Rule 37 — the terms the cart owes: `required` (the published version this stay has not accepted yet, with the id the order must
   * carry) and `accepted` (the version it already accepted, for the note under the cart). An activity whose plugin is off, or with
   * nothing published, asks nothing.
   */
  function termsOf(stay, judged, lang) {
    const out = { required: [], accepted: [], currents: new Map() };
    if (!judged.lines.some((l) => l.item && l.item.hourly && !l.unavailable)) return out;
    const activity = termsActivities.find(HOURLY_ACTIVITY);
    const current = activity ? termsModel.getCurrent(HOURLY_ACTIVITY) : null;
    if (!current) return out;
    out.currents.set(HOURLY_ACTIVITY, current);
    const previous = stay.demo ? null : termsModel.findAcceptanceByReservation(stay.id, HOURLY_ACTIVITY);
    if (previous && previous.termsVersionId === current.id) {
      const format = lang === 'en' ? termsDateEn : termsDate;
      out.accepted.push({
        activity: HOURLY_ACTIVITY, label: activity.label, version: current.version, acceptedAtLabel: format.format(new Date(previous.acceptedAt)),
      });
    } else {
      out.required.push({
        activity: HOURLY_ACTIVITY, label: activity.label, version: current.version, versionId: current.id, url: `/terms/${HOURLY_ACTIVITY}`,
      });
    }
    return out;
  }

  /** `GET /terms/:activity` — rule 37: the text of the current version of an activity's terms, in the request's language. */
  function termsText(req, res) {
    const activity = termsActivities.find(req.params.activity);
    const current = activity ? termsModel.getCurrent(activity.key) : null;
    if (!current) return fail(res, refusal(404, 'TERMS_NOT_FOUND', 'termsNotFound'));
    const lang = languageOf(req, req.guest.stay);
    return publicHttp.ok(res, {
      activity: activity.key, label: activity.label, version: current.version, versionId: current.id, html: lang === 'en' ? current.htmlEn : current.htmlFr,
    });
  }

  function quoteOf(guest, body, at, lang, { early = null } = {}) {
    const judged = judge(guest, body, at, lang);
    // Rule 80 — a session the picker would not offer is refused before anything is priced.
    const crafted = early ? early(judged) : null;
    if (crafted) return { refusal: crafted };
    const priced = price(guest.stay, judged, at);
    if (priced.refusal) return { refusal: priced.refusal };
    const unbilled = unbilledLine(judged, priced.byKey);
    if (unbilled) return { refusal: refusal(409, 'ITEM_UNAVAILABLE', 'itemNotBillable', { title: unbilled.shownTitle }) };
    const lines = judged.lines.map((l) => lineView(l, priced.byKey, lang));
    const terms = termsOf(guest.stay, judged, lang);
    return {
      judged,
      priced,
      terms,
      quote: {
        lines,
        ...(terms.required.length ? { termsRequired: terms.required } : {}),
        ...(terms.accepted.length ? { termsAccepted: terms.accepted } : {}),
        total: priced.total,
        totalLabel: labels.priceLabel(priced.total, lang),
        needsDelivery: judged.needsDelivery,
        ...(judged.needsDelivery ? { deliverAt: judged.deliverAt, ...(body.deliverAt && !judged.deliverAtValid ? { deliverAtUnavailable: true } : {}) } : {}),
      },
    };
  }

  // The envelope's `details` (§4.3): an object here — the units left, the fresh quote — in the request's language.
  const fail = failGuest;

  function guarded(handler) {
    return async (req, res) => {
      try {
        return await handler(req, res);
      } catch (err) {
        if (err && err.status && err.code) return fail(res, err);
        throw err;
      }
    };
  }

  const SHOP_CLOSED = Object.freeze(refusal(409, 'SHOP_CLOSED', 'shopClosed'));

  /** Rules 27, 65, 104 — orders are taken while the stay clock says they are collected at the arrival or the departure. */
  const shopOpen = (guest) => shopState(shop.collectionOf(guest.stay)).open;

  const SHOP_AWAY = Object.freeze(refusal(409, 'SHOP_CLOSED', 'shopClosedUntilDeparture'));

  /** specs/pricing/hourly-absences.md rule 12ter — an article (anything but bath sessions) while the shop is closed to this guest. */
  const articleClosed = ({ stay, lodging }, lines, at) => lines.some((l) => !(l.kind === 'resource' && l.sessions))
    && Boolean((absenceNotice({
      now: at, stay, schedule: shop.scheduleOf(lodging, at), lang: 'fr',
    }) || {}).closed);

  /** `POST /orders/quote` — rule 32: the cart's total is always this answer. */
  const quote = guarded((req, res) => {
    const error = orderInputError(req.body, { withPayment: false });
    if (error) return fail(res, error);
    const lang = languageOf(req, req.guest.stay);
    const at = now();
    if (!shopOpen(req.guest)) return fail(res, SHOP_CLOSED);
    if (articleClosed(req.guest, req.body.lines, at)) return fail(res, SHOP_AWAY);
    const out = quoteOf(req.guest, req.body, at, lang);
    if (out.refusal) return fail(res, out.refusal);
    return publicHttp.ok(res, out.quote);
  });

  const lodgingName = (propertyId) => {
    const lodging = lodgings().get(propertyId);
    return lodging ? lodging.name : '';
  };
  // Composed-stay-guest-lifecycle rule 2 — a composed stay is named as the stay in the staff's notification and in the guest's promise.
  const stayNameOf = (stay, lang = 'fr') => stayLodgingName(stay, lodgingName(stay.propertyId), lang);

  /** Rule 44 — « Commandes clients »: the staff who subscribed are told of an order sold (the `extraSale.sold` observer) or of a paid one that could not be honoured. Best effort. */
  function notifyStaff(order, { conflict = false, refundCents = 0, reason: trueReason = null } = {}) {
    const stay = stays().byId(order.reservationId) || {};
    const text = labels.pushText(order, { lodging: stayNameOf(stay), firstName: stay.clientFirstName, now: now() });
    const refund = refundCents > 0 ? `${text} — trop-perçu de ${labels.priceLabel(refundCents / 100)} à rembourser` : text;
    const reason = trueReason || (isArrivalOrder(order) ? 'heure ou séance plus disponible' : 'créneau, article ou prix plus disponible');
    const body = conflict ? `${text} — payée, mais ${reason} : à rembourser` : refund;
    Promise.resolve()
      .then(() => push().sendToPref('guest-orders', { title: conflict ? 'Commande client à rembourser' : `Commande client #${order.id}`, body, url: labels.staffTarget(order, { conflict }) }))
      .catch(() => {});
  }

  // Rule 43 — a staff-prepared line says so in the order's own snapshot: the planning card lists those lines only.
  const snapshot = (judged, byKey, lang) => judged.lines.filter((l) => !l.unavailable).map((l) => {
    const view = lineView(l, byKey, lang);
    const { unavailableMornings, label, breakdown, ...kept } = view;
    kept.title = l.title;
    if (kept.sessions) kept.sessions = l.kept.map(({ date, start, end, equipment }) => ({ date, start, end, ...(equipment ? { equipment } : {}) }));
    if (l.item && isStaffItem(l.item)) kept.needsStaff = true;
    if (l.item && l.item.noFreeUnits) kept.noFreeUnits = true;
    if (l.supplement) kept.supplement = l.supplement;
    return kept;
  });

  /** §4.3 — the first answer to an order a replayed `Idempotency-Key` names. */
  function replay(res, order) {
    if (order.payment === 'card') {
      const waiting = order.status === 'awaiting_payment';
      const live = waiting && order.heldUntil && new Date(order.heldUntil) > now();
      if (live && order.paymentUrl) return publicHttp.ok(res, { orderId: order.id, paymentUrl: order.paymentUrl });
      if (live) return fail(res, refusal(409, 'ORDER_IN_PROGRESS', 'orderInProgress'));
      // Paid meanwhile: the first order stands, shown without a link to pay again.
      if (['paid', 'delivered'].includes(order.status)) return publicHttp.ok(res, { orderId: order.id, status: order.status });
      if (!waiting) return fail(res, refusal(409, 'ORDER_KEY_SPENT', 'orderKeySpent'));
      return fail(res, refusal(502, 'PAYMENT_UNAVAILABLE', 'cardUnavailable'));
    }
    return publicHttp.ok(res, { orderId: order.id, status: 'confirmed' });
  }

  const isUniqueClash = (err) => Boolean(err && err.code === 'SQLITE_CONSTRAINT_UNIQUE');

  /**
   * Rule 80 — a session the slot picker would not offer is refused first, before any pricing, nothing written: `SLOT_TAKEN` when
   * another use of the bath holds it, `SLOT_UNAVAILABLE` for every other reason (closed, past, heating, staff, off the grid).
   */
  function craftedSession(judged) {
    const bad = judged.lines.flatMap((l) => (l.sessions || []).filter((x) => x.unavailable && SLOT_REASONS.has(x.reason)));
    if (!bad.length) return null;
    return bad.some((x) => x.reason === 'taken') ? refusal(409, 'SLOT_TAKEN', 'slotGone') : refusal(409, 'SLOT_UNAVAILABLE', 'slotUnavailable');
  }

  /** `POST /orders` — rules 30, 33-37, 80. */
  const create = guarded(async (req, res) => {
    const error = orderInputError(req.body, { withPayment: true });
    if (error) return fail(res, error);
    const rawKey = req.get('Idempotency-Key');
    if (rawKey !== undefined && !CLIENT_KEY.test(rawKey)) return fail(res, invalid('invalidRequest'));
    const clientKey = rawKey || null;
    const sessionId = req.guest.session.id;
    const { stay } = req.guest;
    if (stay.demo && clientKey) {
      const simulated = demoOrders().findByClientKey(sessionId, clientKey);
      if (simulated) return publicHttp.ok(res, { orderId: simulated.id, status: 'confirmed', demo: true });
    }
    const earlier = clientKey && !stay.demo ? orders().findByClientKey(sessionId, clientKey) : null;
    if (earlier) return replay(res, earlier);
    const lang = languageOf(req, stay);
    const at = now();
    if (!shopOpen(req.guest)) return fail(res, SHOP_CLOSED);
    if (articleClosed(req.guest, req.body.lines, at)) return fail(res, SHOP_AWAY);
    const out = quoteOf(req.guest, req.body, at, lang, { early: craftedSession });
    if (out.refusal) return fail(res, out.refusal);
    const { judged, priced, quote: answer } = out;
    const gone = judged.lines.filter((l) => l.unavailable || (l.sessions || []).some((s) => s.unavailable) || l.unavailableMornings);
    const short = gone.find((l) => l.outOfStock);
    if (short) {
      return fail(res, { ...refusal(409, 'OUT_OF_STOCK'), message: `${short.shownTitle || short.title} — ${short.outOfStock.label}` }, {
        itemKey: `${short.kind}:${short.id}`, left: short.outOfStock.left, quote: answer,
      });
    }
    if (gone.length) return fail(res, refusal(409, 'ITEM_UNAVAILABLE', 'itemGone'), { quote: answer });
    if (judged.needsDelivery && !judged.deliverAt) {
      return fail(res, req.body.deliverAt
        ? refusal(409, 'DELIVERY_TIME_UNAVAILABLE', 'deliveryGone')
        : invalid('chooseDelivery'), { quote: answer });
    }
    const ceiling = Number(maxOrderTotal()) || 500;
    if (priced.total > ceiling) return fail(res, limit('maxTotal', { amount: labels.priceLabel(ceiling, lang) }));
    const lines = snapshot(judged, priced.byKey, lang);
    const free = priced.total <= 0;
    if (!free && req.body.payment === 'none') return fail(res, invalid('choosePayment'));
    const termsRefusal = acceptTerms({ acceptedTerms: req.body.acceptedTerms, ip: req.ip, userAgent: req.get('user-agent') }, stay, out.terms, at);
    if (termsRefusal) return fail(res, termsRefusal, { quote: answer });
    const mode = fulfilment();
    const delivery = { fulfilment: mode.mode, pickupPlace: mode.place };

    // Demo mode rule 10 — validated and priced like a real order, then answered as a confirmed one that was written nowhere: no order row, no line on a
    // fiche, no slot, no payment link, no stock count, no push. The guard sits before the first side effect below.
    if (stay.demo) {
      // The real path's own refusal, before anything is simulated: a card order needs an active provider (rule 33).
      if (!free && req.body.payment === 'card' && !paymentProviders.active()) return fail(res, refusal(409, 'CARD_UNAVAILABLE', 'cardToNote'));
      const simulated = demoOrders().add(sessionId, {
        reservationId: null,
        payment: free ? 'none' : req.body.payment,
        status: 'confirmed',
        lines,
        total: priced.total,
        deliverAt: judged.deliverAt,
        ...delivery,
        clientKey,
        collectAt: shop.collectionOf(stay),
        createdAt: at.toISOString(),
        deliverMoved: 0,
        amendmentsJson: null,
      });
      return publicHttp.ok(res, { orderId: simulated.id, status: 'confirmed', demo: true });
    }

    // Rules 25, 34 — a note or 0 € order: confirmed and sold on the fiche in one transaction, its lines appended (rules 8, 9, 13).
    if (free || req.body.payment === 'note') {
      let order = null;
      let moved = [];
      let written = null;
      try {
        written = sale().sell(stay.id, priced.lines.flatMap(requestsOf), {
          source: ORDER_SALE_SOURCE,
          now: at,
          customerChannel: true,
          acceptedTotalCents: Math.round(priced.total * 100),
          orderRef: () => {
            order = orders().create({
              reservationId: stay.id, sessionId, payment: free ? 'none' : 'note', status: 'confirmed',
              lines, total: priced.total, deliverAt: judged.deliverAt, ...delivery, clientKey, collectAt: shop.collectionOf(stay), now: at,
            });
            return `order:${order.id}`;
          },
          history: () => historyOf(order.id),
          within: (result) => {
            orders().setCollectAt(order.id, result.collectAt);
            moved = countStock(stay.id, at);
            writeComposition(stay.id, lines);
          },
        });
      } catch (err) {
        if (clientKey && isUniqueClash(err)) return replay(res, orders().findByClientKey(sessionId, clientKey));
        throw err;
      }
      if (written.status !== 200) return fail(res, engineRefusal(written, judged), { quote: answer });
      alertStock(moved);
      return publicHttp.ok(res, { orderId: order.id, status: 'confirmed' });
    }

    // Rule 33 — « Payer maintenant »: the order row only lets the payment find its order; it reserves nothing and the staff sees nothing of it (rule 35).
    if (!paymentProviders.active()) return fail(res, refusal(409, 'CARD_UNAVAILABLE', 'cardToNote'));
    let order;
    try {
      order = orders().create({
        reservationId: stay.id, sessionId, payment: 'card', status: 'awaiting_payment',
        lines, total: priced.total, deliverAt: judged.deliverAt, heldUntil: new Date(at.getTime() + HOLD_MS).toISOString(), ...delivery, clientKey, collectAt: shop.collectionOf(stay), now: at,
      });
    } catch (err) {
      if (clientKey && isUniqueClash(err)) return replay(res, orders().findByClientKey(sessionId, clientKey));
      throw err;
    }
    const host = guestHost();
    try {
      const link = await payments().basketLink(stay.id, {
        source: ORDER_SOURCE,
        ref: order.id,
        title: `Commande #${order.id}`,
        lines: basketLines(lines),
      }, { redirectUrl: host ? `https://${host}/commande/${order.id}` : null });
      orders().setPaymentLink(order.id, link.linkId, link.url);
      return publicHttp.ok(res, { orderId: order.id, paymentUrl: link.url });
    } catch (err) {
      orders().markFailed(order.id, now());
      return fail(res, refusal((err && err.httpStatus) || 502, (err && err.error) || 'PAYMENT_UNAVAILABLE', 'cardUnavailable'));
    }
  });

  /** Rule 33 — the link bills exactly the quoted total: the order's own lines (a sale adds nothing beside them, pricing-components rules 8, 9). */
  const basketLines = (lines) => lines.filter((l) => l.total > 0).map((l) => ({ title: l.title, amountCents: Math.round(l.total * 100) }));

  /**
   * Rule 76 — where an order collected at the departure stands: `collected` once a « Régler ma note » link of the stay was paid after the order was
   * created (any sale withdraws the open link, so a paid link covers what was sold before it — a breakfast joining an existing line included),
   * or the end-of-stay complement is collected; else null (still on the note). The ORDER is judged, never its sale lines.
   */
  function departureStateOf(order) {
    if (!['confirmed', 'paid', 'delivered'].includes(order.status)) return null;
    if (stays().departureComplementCollected(order.reservationId)) return 'collected';
    return stays().noteSettledAfter(order.reservationId, order.createdAt) ? 'collected' : null;
  }

  /** Rules 38, 41ter — what a guest reads of an order. */
  function orderView(stored, { lang, resourceLines = null, demoStay = null }) {
    const T = labels.textOf(lang);
    // The guest reads the article titles in their language; the stored French lines stay the team's (rule 61).
    const order = labels.inLanguage(stored, translator ? translator(lang) : null);
    const chip = labels.deliveryChip(order, lang);
    const stay = demoStay || stays().byId(order.reservationId) || {};
    const composed = composedNameOf(demoStay ? null : stay, lang);
    const promised = labels.promiseOf(order, {
      lodging: composed ? composed.name : lodgingName(stay.propertyId), lodgingTo: composed ? composed.to : null, now: now(), lang,
    });
    const arrival = order.collectAt === 'arrival' && !demoStay ? stays().arrivalComplementState(order.reservationId) : null;
    const departure = order.collectAt === 'departure' && order.payment === 'note' && !demoStay ? departureStateOf(order) : null;
    const notices = [];
    if (order.status === 'paid_conflict') notices.push(T.conflict);
    if (order.deliverMoved && ['paid', 'confirmed'].includes(order.status)) notices.push(order.deliverAt ? T.movedOnly : T.movedNone);
    // Rule 73 — a stay moved under its order: the time is no longer inside the dates, the team replans it.
    if (!demoStay && ['paid', 'confirmed'].includes(order.status) && outsideStay(order, stay)) notices.push(T.reviewTime);
    // Edge case — the planning is the truth: a session of the order the operator moved or removed.
    if (resourceLines && ['confirmed', 'paid', 'delivered'].includes(order.status)) {
      const placed = new Set(resourceLines.flatMap((l) => (l.sessions || []).map((s) => `${l.resourceId}|${s.date}|${s.start}|${s.end}`)));
      const moved = order.lines.some((l) => l.kind === 'resource' && (l.sessions || []).some((s) => !placed.has(`${l.id}|${s.date}|${s.start}|${s.end}`)));
      if (moved) notices.push(T.modified);
    }
    return {
      id: order.id,
      ...(demoStay ? { demo: true } : {}),
      createdAt: order.createdAt,
      deliverAt: order.deliverAt,
      lines: order.lines.map(({ needsStaff, ...l }) => ({ ...l, label: labels.lineLabel(l, lang), totalLabel: labels.priceLabel(l.total, lang) })),
      total: order.total,
      totalLabel: labels.priceLabel(order.total, lang),
      payment: order.payment,
      status: order.status,
      // Rule 38bis — the home's « Commandes en cours » row shows only these.
      inProgress: isInProgress(order, now()),
      statusLabel: labels.statusLabel(order, lang, { arrival, departure }),
      // Rule 119 — the timeline's payment step wears the chip's wording (« À régler à l'arrivée », « Sur votre note », « Réglée »).
      ...(order.payment === 'note' && ['confirmed', 'paid', 'delivered'].includes(order.status) ? { onSiteLabel: labels.statusLabel(order, lang, { arrival, departure }) } : {}),
      collectAt: order.collectAt === 'arrival' ? 'arrival' : 'departure',
      // Rules 76, 87 — an order the team changed at the arrival says so, with its new lines and total above.
      ...(order.amendmentsJson && order.amendmentsJson !== '[]' ? { amendedLabel: T.amended } : {}),
      ...(chip ? { deliveryLabel: chip } : {}),
      fulfilment: order.fulfilment === 'pickup' ? 'pickup' : 'delivery',
      promise: promised.promise,
      ...(promised.extraPromises.length ? { extraPromises: promised.extraPromises } : {}),
      ...(notices.length ? { notices } : {}),
      // Rule 35 — « Reprendre le paiement »: an unpaid card order's link, while it still lives (its 30 minutes).
      ...(order.status === 'awaiting_payment' && order.paymentUrl && order.heldUntil && Date.parse(order.heldUntil) > now().getTime()
        ? { paymentUrl: order.paymentUrl } : {}),
      // Rule 35 — an abandoned order's lines go back in the cart.
      // An abandoned arrival hour has no cart: the sheet offers the hour again.
      ...(order.status === 'abandoned' && !isArrivalOrder(order) && !isPartyOrder(order) ? { cartLines: order.lines.map(cartLineOf) } : {}),
    };
  }

  function cartLineOf(line) {
    if (line.kind === 'breakfast') return { kind: 'breakfast', id: line.id, mornings: line.mornings, time: line.time, persons: line.persons, ...(line.composition ? { composition: line.composition } : {}) };
    if (line.kind === 'resource' && Array.isArray(line.sessions) && line.sessions.length) {
      return { kind: 'resource', id: line.id, sessions: line.sessions.map(({ date, start, end, equipment }) => ({ date, start, end, ...(equipment ? { equipment } : {}) })) };
    }
    return { kind: line.kind, id: line.id, quantity: line.quantity };
  }

  const placedLines = (stay) => shop.soldFor({ stay, lodging: { propertyId: stay.propertyId } }).extras.resourceLines;

  /** `GET /orders` — rule 38: the stay's orders from every session. */
  function list(req, res) {
    const { stay } = req.guest;
    const lang = languageOf(req, stay);
    // Demo mode rule 11 — the session's simulated orders, from memory.
    if (stay.demo) return publicHttp.ok(res, { orders: demoOrders().list(req.guest.session.id).map((o) => orderView(o, { lang, demoStay: stay })) });
    const resourceLines = placedLines(stay);
    return publicHttp.ok(res, { orders: orders().listForStay(stay.id).map((o) => orderView(o, { lang, resourceLines })) });
  }

  const ownOrder = (req) => {
    if (req.guest.stay.demo) return demoOrders().find(req.guest.session.id, req.params.id);
    const id = /^\d+$/.test(String(req.params.id)) ? Number(req.params.id) : NaN;
    const order = Number.isInteger(id) ? orders().findById(id) : null;
    return order && Number(order.reservationId) === Number(req.guest.stay.id) ? order : null;
  };
  const notFound = (res) => fail(res, refusal(404, 'ORDER_NOT_FOUND', 'orderNotFound'));

  // §4.3 — when each link was last read at the provider for the return page.
  const refreshedAt = new Map();

  /** `GET /orders/:id` — the return page polls it; an unpaid card order reads its link at the provider, every 10 s at most. */
  async function read(req, res) {
    let order = ownOrder(req);
    if (!order) return notFound(res);
    if (req.guest.stay.demo) return publicHttp.ok(res, orderView(order, { lang: languageOf(req, req.guest.stay), demoStay: req.guest.stay }));
    const at = now().getTime();
    if (order.status !== 'awaiting_payment' && order.paymentLinkId) refreshedAt.delete(order.paymentLinkId);
    if (order.status === 'awaiting_payment' && order.paymentLinkId && !(at - (refreshedAt.get(order.paymentLinkId) || -Infinity) < REFRESH_MS)) {
      refreshedAt.set(order.paymentLinkId, at);
      await payments().refreshBasketLink(order.paymentLinkId);
      order = orders().findById(order.id);
    }
    return publicHttp.ok(res, orderView(order, { lang: languageOf(req, req.guest.stay), resourceLines: placedLines(req.guest.stay) }));
  }

  /** `POST /orders/:id/abandon` — rule 35: the guest gives up the card payment; holds released, lines back in the cart. */
  async function abandon(req, res) {
    const order = ownOrder(req);
    if (!order) return notFound(res);
    // Demo mode rule 11 — giving a simulated order up removes it; its lines go back in the cart like an abandoned one.
    if (req.guest.stay.demo) {
      demoOrders().remove(req.guest.session.id, order.id);
      return publicHttp.ok(res, orderView({ ...order, status: 'abandoned' }, { lang: languageOf(req, req.guest.stay), demoStay: req.guest.stay }));
    }
    if (order.status !== 'awaiting_payment') return fail(res, refusal(409, 'ORDER_NOT_PENDING', 'orderNotPending'));
    const moved = orders().markAbandoned(order.id, now());
    if (moved && order.paymentLinkId) {
      try { await payments().withdrawBasketLink(order.paymentLinkId); } catch { /* the link lapses within 30 minutes anyway */ }
    }
    const current = orders().findById(order.id);
    return publicHttp.ok(res, orderView(current, { lang: languageOf(req, req.guest.stay) }));
  }

  /**
   * Rule 35 — a paid order whose `deliverAt` is earlier than payment + lead moves to the next delivery time, and
   * says so. `{ deliverAt, moved }`.
   */
  function deliveryAfterPayment(order, stay, at) {
    if (!order.deliverAt) return { deliverAt: null, moved: false };
    const lodging = { propertyId: stay.propertyId };
    const { sold } = shop.soldFor({ stay, lodging });
    const staff = order.lines.filter((l) => l.kind === 'option')
      .map((l) => sold.find((s) => s.kind === 'option' && Number(s.row.id) === Number(l.id)))
      .filter((s) => s && isStaffItem(s));
    const lead = staff.length ? Math.max(...staff.map((s) => Number(s.item.leadMinutes) || 0)) : 0;
    return deliveryMoment({
      deliverAt: order.deliverAt, leadMinutes: lead, at, stay, schedule: shop.scheduleOf(lodging, at),
    });
  }

  /**
   * Guest-app-arrival-time rule 40 — the standing orders of the arrival day to be delivered before the new arrival hour move to the next delivery slot, in the
   * hour change's own transaction. → one note per order: `{ orderId, text }`, said in the guest's words; none free → left as it was and said.
   */
  function moveDeliveriesAfter(stay, { time, at, lang = 'fr' }) {
    const arrival = wallClockToDate(stay.startDate, time).getTime();
    const T = labels.textOf(lang);
    const lodging = { propertyId: stay.propertyId };
    const notes = [];
    for (const order of orders().listForStay(stay.id)) {
      if (!['confirmed', 'paid'].includes(order.status) || !order.deliverAt || isArrivalOrder(order)) continue;
      const wanted = Date.parse(order.deliverAt);
      if (!(wanted < arrival) || parisDate(new Date(wanted)) !== stay.startDate) continue;
      const { sold } = shop.soldFor({ stay, lodging });
      const staff = order.lines.filter((l) => l.kind === 'option')
        .map((l) => sold.find((s) => s.kind === 'option' && Number(s.row.id) === Number(l.id)))
        .filter((s) => s && isStaffItem(s));
      const lead = staff.length ? Math.max(...staff.map((s) => Number(s.item.leadMinutes) || 0)) : 0;
      const next = deliveryInstants({ stay, lodging, leadMinutes: lead, at }).find((ms) => ms >= arrival);
      if (next) {
        const moved = orders().setDelivery(order.id, new Date(next).toISOString());
        notes.push({ orderId: order.id, text: labels.movedNotice(moved.deliverAt, new Date(at), lang) });
      } else {
        notes.push({ orderId: order.id, text: T.arrivalLater });
      }
    }
    return notes;
  }

  /** Middleware — without the shop module, an order page belongs to the guest only when it is an arrival-hour payment (rule 15). */
  const arrivalOrderOnly = (req, res, next) => {
    const order = ownOrder(req);
    return order && (isArrivalOrder(order) || isPartyOrder(order)) ? next() : fail(res, refusal(404, 'MODULE_OFF', 'moduleOff'));
  };
  /** Middleware — without the shop module, only the terms of a bath (the hour change moves a session) are readable. */
  const hourlyTermsOnly = (req, res, next) => (req.params.activity === 'resource' ? next() : fail(res, refusal(404, 'MODULE_OFF', 'moduleOff')));

  /** The order's sessions against the planning as it is now (rule 36). */
  function sessionsStillFree(order, stay, at) {
    const lodging = { propertyId: stay.propertyId };
    const canIgnite = ignitionInHours(shop.scheduleOf(lodging, at));
    return order.lines.filter((l) => l.kind === 'resource' && Array.isArray(l.sessions) && l.sessions.length).every((line) => {
      const verdict = scheduler() && scheduler().validateSessions({
        resourceId: Number(line.id), propertyId: stay.propertyId, stay, sessions: line.sessions, now: at, heatFrom: at, canIgnite,
      });
      return Boolean(verdict && verdict.ok);
    });
  }

  // The sale lines of a stored order: its snapshot, with the flag of an article whose offered units are already in place (rule 107).
  const saleLineOf = (line) => ({ ...cartLineOf(line), ...(line.noFreeUnits ? { noFreeUnits: true } : {}), ...(line.supplement ? { supplement: line.supplement } : {}) });
  // Rule 82 — the hours the stay holds are read again at payment: they may have been placed meanwhile.
  const saleLinesOf = (order) => {
    const stay = stays().byId(order.reservationId);
    const { extras, sold } = shop.soldFor({ stay, lodging: { propertyId: stay.propertyId } });
    return order.lines.map((line) => ({
      ...saleLineOf(line),
      ...(line.kind === 'resource' ? {
        title: line.title, heldHours: shop.includedHoursLeft(extras, line.id), freeUsedMinutes: shop.freeUsedMinutes(sold, line.id, extras), propertyId: stay.propertyId,
      } : {}),
    }));
  };

  /** Rule 37quater — a payment whose units went meanwhile (an unpaid order holds none) is a conflict, like a taken slot. */
  function unitsStillLeft(order, at, startDate) {
    const stocks = stock().states(at, startDate);
    return [...stock().unitsOfLines(order.lines).entries()].every(([key, units]) => {
      const state = stocks.get(key);
      return !state || (!state.soldOut && state.left >= units);
    });
  }

  /** Rule 115 — a cleaning paid after the stay got one meanwhile (another order, the fiche) is a conflict: never a second cleaning. */
  function cleaningStillFree(order, stay) {
    const { sold } = shop.soldFor({ stay, lodging: { propertyId: stay.propertyId } });
    return !order.lines.some((line) => line.kind === 'option'
      && sold.some((s) => s.alreadyTaken && s.kind === 'option' && Number(s.row.id) === Number(line.id)));
  }

  /**
   * Rules 35-36, 85, 108 — the order's side of its paid link, run by the core inside the payment's effect. Its lines are sold at that
   * moment's price on the fiche already paid (`extraSale.sell` with the card money, written once, never collected again) when its slots
   * are still free and its price has not risen above what was paid; else `paid_conflict`, nothing reaches the fiche and the money opens a refund obligation of origin
   * `orderConflict` (rule 75). A sale that now costs less than was paid leaves the gap owed back (`refundCents`).
   */
  function paid({ reservationId, ref, linkId, amountCents, paidDate, paidAt, providerPaymentId }) {
    const order = orders().findById(ref);
    if (!order || Number(order.reservationId) !== Number(reservationId)) return notHonoured('commande introuvable');
    // Loop t2 D2-2 — a link pays the order it was issued for: another order wearing the same id (counter reused after an erase) is never sold with it.
    if (order.paymentLinkId != null && linkId != null && Number(order.paymentLinkId) !== Number(linkId)) return notHonoured('commande introuvable');
    if (['paid', 'delivered', 'paid_conflict', 'confirmed'].includes(order.status)) return { effect: 'guest-order-already-settled' };
    const at = now();
    const stay = stays().byId(order.reservationId);
    const paidCents = Math.round(Number(amountCents) || 0);
    let outcome = null;
    let moved = [];
    let arrivalNotice = null;
    let partyNotice = null;
    db().transaction(() => {
      db().prepare('UPDATE guest_orders SET heldUntil = NULL WHERE id = ?').run(order.id);
      const conflict = (reason = 'créneau ou article plus disponible, commande non honorée') => {
        orders().markPaidConflict(order.id, { now: at, paidAt });
        outcome = notHonoured(reason);
      };
      // Rule 35 — abandoned, its lines went back to the cart: a payment landing now is never committed.
      if (order.status === 'abandoned') return conflict('commande abandonnée avant le paiement, commande non honorée');
      // Loop t1 AG-5, AG-6 (rules 72, 108 d) — an order cancelled with its stay before its payment landed is never sold, even on a stay restored since:
      // the payment is a conflict, shown « Payée · à rembourser » and pushed to the staff.
      if (order.status === 'cancelled') return conflict('commande annulée avant le paiement, commande non honorée');
      // Rule 37quater — an unpaid order held nothing: the payment finds what is left at that moment.
      // specs/guest-app/guest-app-arrival-time.md rule 15 — an arrival hour paid by card is judged and written again by the stay's own hour change.
      // specs/guest-app/guest-app-party-and-beds.md rule 7 — travellers paid by card are judged and written again by the stay's own save.
      if (isPartyOrder(order)) {
        if (!stay || stay.kind !== 'reservation') return conflict('séjour introuvable, voyageurs non ajoutés');
        const settled = party().paid(order, {
          at, paidCents, paidDate, paidAt,
        });
        if (settled.conflict) return conflict(settled.conflict);
        partyNotice = settled.notify;
        outcome = settled.overpaidCents > 0
          ? partlyOwed('guest-order-paid', settled.overpaidCents, `voyageurs facturés ${labels.priceLabel((paidCents - settled.overpaidCents) / 100)} au lieu de ${labels.priceLabel(paidCents / 100)}`)
          : { effect: 'guest-order-paid' };
        return null;
      }
      if (isArrivalOrder(order)) {
        if (!stay || stay.kind !== 'reservation') return conflict();
        const settled = arrivalTime().paid(order, {
          at, paidCents, paidDate, paidAt, providerPaymentId,
        });
        if (settled.conflict) return conflict(settled.conflict);
        arrivalNotice = settled.notify;
        outcome = settled.overpaidCents > 0
          ? partlyOwed('guest-order-paid', settled.overpaidCents, `heure d’arrivée facturée ${labels.priceLabel((paidCents - settled.overpaidCents) / 100)} au lieu de ${labels.priceLabel(paidCents / 100)}`)
          : { effect: 'guest-order-paid' };
        return null;
      }
      if (!stay || stay.kind !== 'reservation' || !sessionsStillFree(order, stay, at) || !unitsStillLeft(order, at, stay.startDate) || !cleaningStillFree(order, stay)) return conflict();
      const delivery = deliveryAfterPayment(order, stay, at);
      const written = sale().sell(order.reservationId, saleLinesOf(order).flatMap(requestsOf), {
        source: ORDER_SALE_SOURCE,
        now: at,
        orderRef: `order:${order.id}`,
        history: historyOf(order.id, { paid: true }),
        paid: {
          amountCents: paidCents, paidDate, reference: providerPaymentId, ref: String(order.id), source: ORDER_SOURCE,
        },
        within: (result) => {
          orders().setCollectAt(order.id, result.collectAt);
          writeComposition(order.reservationId, order.lines);
          orders().markPaid(order.id, { now: at, paidAt, deliverAt: delivery.deliverAt, deliverMoved: delivery.moved });
          moved = countStock(order.reservationId, at);
          outcome = result.overpaidCents > 0
            ? partlyOwed('guest-order-paid', result.overpaidCents, `commande facturée ${labels.priceLabel((paidCents - result.overpaidCents) / 100)} au lieu de ${labels.priceLabel(paidCents / 100)}`)
            : { effect: 'guest-order-paid' };
        },
      });
      if (written.status !== 200) conflict(written.body && written.body.code === 'PRICE_ROSE' ? 'prix de la commande augmenté avant le paiement, commande non honorée' : undefined);
      return null;
    })();
    alertStock(moved);
    const after = orders().findById(order.id);
    if (after.status === 'paid_conflict') notifyStaff(after, { conflict: true, reason: outcome && outcome.reason });
    // Rule 25 — the arrival hour's push leaves once the payment is committed, never before.
    if (arrivalNotice) arrivalNotice();
    if (partyNotice) partyNotice();
    return outcome;
  }

  /**
   * Rule 55 (pricing-components) — the observer of `extraSale.sold`: a sale of source `shop` that names one of this plugin's orders tells the
   * staff of it. A sale of another source, or one that names no order, is none of its business.
   */
  function orderSold({ source, orderRef } = {}) {
    const match = source === ORDER_SALE_SOURCE ? /^order:(\d+)$/.exec(String(orderRef || '')) : null;
    const order = match ? orders().findById(Number(match[1])) : null;
    if (order) notifyStaff(order);
  }

  /** Rule 36 — every minute: an order unpaid 30 minutes on expires and its slots go back to the planning. */
  function expireDue() {
    return orders().expireDue(now());
  }

  return {
    quote, create, termsText: guarded(termsText), list, read: guarded(read), abandon: guarded(abandon), paid, expireDue, orderView, orderSold, replay, moveDeliveriesAfter, arrivalOrderOnly, hourlyTermsOnly,
  };
}

module.exports = {
  ORDER_SOURCE, ORDER_REFUND_LABELS, buildOrdersController, orderInputError,
};
