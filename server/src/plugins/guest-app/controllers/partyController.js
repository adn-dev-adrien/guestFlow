/**
 * « Voyageurs » — the travellers a guest adds to the stay (specs/guest-app/guest-app-party-and-beds.md rules 1-10).
 *
 *   `/me`'s `stay.partyLabel`                  → « 8 voyageurs + 1 bébé »
 *   GET  /public/v1/guest/party                → { partyLabel, kinds, left, capacity, payments }
 *   POST /public/v1/guest/party/quote { add }  → { lines, totalCents, totalLabel, free, buttons, noteLabel, canCard, canNote } · 409 PARTY_OVER_CAPACITY
 *   POST /public/v1/guest/party { add, payment, quotedTotalCents } (Idempotency-Key)
 *                                              → { written, notice, orderId } (note, 0 €) | { orderId, paymentUrl } (card) · 409 PARTY_QUOTE_STALE | PARTY_OVER_CAPACITY | PARTY_NO_CARD
 *
 * Adding is open at any time while the stay is not over (rule 2bis), for the whole stay. Every figure is the core's (`reservations.travellersFacts`, a dry run of the fiche's save; the write
 * is `reservations.addTravellers`, through the same save); this controller judges what only the plugin knows (the card order, the push, the notice). A card payment writes nothing
 * until it is paid (`paid`, called by the order book); a note or 0 € addition is written at once. A demo stay validates and answers, and writes nothing.
 */

const sdk = require('../../sdk');
const { languageOf } = require('../language');
const { fail, refusal } = require('../refusals');
const words = require('../partyWords');
const bedPlan = require('../bedPlan');
const { buildOverflow } = require('../overflow');
const { isObject, invalid } = require('./inputShape');

const publicHttp = sdk.coreModule('publicHttp');
const paymentProviders = sdk.coreModule('paymentProviders');
const change = () => sdk.coreModule('arrivalTimeChange');

const HISTORY_LABEL = 'Voyageurs ajoutés dans l’application séjour';
const HOLD_MS = 30 * 60 * 1000;
const CLIENT_KEY = /^[A-Za-z0-9._:-]{8,100}$/;
const ORDER_SOURCE = 'guestOrder';
const MAX_ADD = 50;
const ROLLBACK = Symbol('partyRollback');
const PUSH_CHANNEL = 'guest-party';
const CLOSED_BEDS = Object.freeze(['closed', 'closedDone']);

const KIND_LABELS = Object.freeze({
  fr: { adults: 'Adultes', teens: 'Adolescents', children: 'Enfants', babies: 'Bébés' },
  en: { adults: 'Adults', teens: 'Teenagers', children: 'Children', babies: 'Babies' },
});

function buildPartyController({
  db, lodgings, orders, stays, payments, push, guestHost, now, bedsCardOf, replay, links,
}) {
  const reservations = () => sdk.coreModule('reservationsModel');
  // Section D — the overflow lodging offered with the addition (rules 32-38).
  const overflowApi = buildOverflow({
    lodgings, links, orders, stays, push, now, pushChannel: PUSH_CHANNEL, historyLabel: HISTORY_LABEL, bedsCardOf,
  });

  const lodgingName = (stay) => (lodgings().get(stay.propertyId) || {}).name || '';

  /** A guest on a stay that is not over (rule 2bis): a visitor or a finished stay has no page. */
  const writable = (guest) => Boolean(guest.stay && guest.stay.kind === 'reservation' && ['stay', 'preArrival'].includes(guest.mode));

  /** The core's facts of the stay; a demo stay answers from its own counts and the lodging's capacity, and prices nothing. */
  function factsOf(guest, add = null) {
    const { stay } = guest;
    if (!stay.demo) return sdk.core.reservations.travellersFacts(stay.id, add);
    const counts = Object.fromEntries(words.KINDS.map((kind) => [kind, Number(stay[kind] || 0)]));
    const property = reservations().getPropertyCapacity(stay.propertyId) || {};
    const maxGuests = Number(property.maxGuests || 0);
    const maxBabies = Number(property.maxBabies || 0);
    const guests = words.guestsOf(counts);
    const capacity = {
      maxGuests, maxBabies, guests, babies: counts.babies, guestsLeft: maxGuests > 0 ? Math.max(0, maxGuests - guests) : null, babiesLeft: Math.max(0, maxBabies - counts.babies),
    };
    const out = { counts, capacity, composed: false, quote: null, refusal: null };
    if (!add) return out;
    const asked = Object.fromEntries(words.KINDS.map((kind) => [kind, Number(add[kind] || 0)]));
    if ((capacity.guestsLeft !== null && words.guestsOf(asked) > capacity.guestsLeft) || asked.babies > capacity.babiesLeft) {
      return { ...out, refusal: { code: 'PARTY_OVER_CAPACITY', message: null } };
    }
    return { ...out, quote: { supplementCents: 0, taxCents: 0, totalCents: 0, includedCount: words.guestsOf(asked), extraCount: 0, cardPayable: false } };
  }

  /** The guests the lodging still takes: its own ceiling, else (none configured) the places of its bed plan, regular and extra beds; null when neither bounds it. */
  function guestsLeftOf(stay, capacity) {
    if (capacity.guestsLeft !== null) return capacity.guestsLeft;
    const plan = lodgings().bedPlanOf(stay.propertyId);
    return bedPlan.hasBeds(plan) ? Math.max(0, bedPlan.bedsOf(plan).reduce((a, b) => a + b.places, 0) - capacity.guests) : null;
  }

  const overCapacity = (res, refused) => fail(res, { ...refusal(409, 'PARTY_OVER_CAPACITY', 'partyOverCapacity'), ...(refused && refused.message ? { message: refused.message } : {}) });

  /** The body of a quote or an addition: `add` counts, whole numbers, at least one traveller. */
  function addOf(body) {
    if (!isObject(body) || !isObject(body.add) || Object.keys(body.add).some((k) => !words.KINDS.includes(k))) return null;
    const add = Object.fromEntries(words.KINDS.map((kind) => [kind, body.add[kind] === undefined ? 0 : body.add[kind]]));
    if (words.KINDS.some((kind) => !Number.isInteger(add[kind]) || add[kind] < 0 || add[kind] > MAX_ADD)) return null;
    return words.totalOf(add) > 0 ? add : null;
  }

  const paymentsOf = (lang) => ({ canCard: Boolean(paymentProviders.active()), canNote: true, noteLabel: words.wordsOf(lang).noteLabel });

  /** Rules 1, 3 — the page. */
  function read(req, res) {
    const { guest } = req;
    const lang = languageOf(req, guest.stay);
    if (!writable(guest)) return fail(res, refusal(409, 'PARTY_STAY_ENDED', 'partyStayEnded'));
    const facts = factsOf(guest);
    if (!facts) return fail(res, refusal(404, 'PARTY_NOT_OFFERED', 'partyNotOffered'));
    const { counts } = facts;
    const capacity = { ...facts.capacity, guestsLeft: guestsLeftOf(guest.stay, facts.capacity) };
    const labels = KIND_LABELS[lang === 'en' ? 'en' : 'fr'];
    return publicHttp.ok(res, {
      partyLabel: words.partyLabel(counts, lang),
      kinds: words.KINDS.map((key) => ({
        key, label: labels[key], count: counts[key], group: key === 'babies' ? 'babies' : 'guests',
      })),
      left: { guests: capacity.guestsLeft, babies: capacity.babiesLeft },
      capacity: words.capacityView({ name: lodgingName(guest.stay), capacity }, lang),
      offered: !facts.composed,
      payments: paymentsOf(lang),
      overflow: overflowApi.offerOf(guest, lang),
    });
  }

  /** The quote of an addition: the facts' refusal or quote, or the guest refusal to answer. */
  function judge(guest, body, res) {
    if (!writable(guest)) return { answered: fail(res, refusal(409, 'PARTY_STAY_ENDED', 'partyStayEnded')) };
    const add = addOf(body);
    if (!add) return { answered: fail(res, invalid('invalidRequest')) };
    const persons = overflowApi.personsOf(body);
    if (persons === false) return { answered: fail(res, invalid('invalidRequest')) };
    if (persons) {
      const facts = factsOf(guest, null);
      if (!facts || facts.composed) return { answered: fail(res, refusal(404, 'PARTY_NOT_OFFERED', 'partyNotOffered')) };
      const judged = overflowApi.judge(guest, add, persons, { guestsLeft: guestsLeftOf(guest.stay, facts.capacity) });
      if (judged.refusal) return { answered: judged.refusal.refused ? overCapacity(res, judged.refusal.refused) : fail(res, refusal(judged.refusal.status, judged.refusal.code, judged.refusal.key)) };
      return { add, quote: judged.quote };
    }
    const facts = factsOf(guest, add);
    if (!facts || facts.composed) return { answered: fail(res, refusal(404, 'PARTY_NOT_OFFERED', 'partyNotOffered')) };
    if (facts.refusal) return { answered: overCapacity(res, facts.refusal) };
    if (!facts.quote) return { answered: fail(res, refusal(409, 'PARTY_NOT_OFFERED', 'partyNotOffered')) };
    const left = guestsLeftOf(guest.stay, facts.capacity);
    if (left !== null && words.guestsOf(add) > left) return { answered: overCapacity(res, null) };
    return { add, quote: facts.quote };
  }

  const viewOf = (quote, add, lang, stay = null) => {
    const view = quote.overflow ? overflowApi.view(quote, add, lang, stay ? lodgingName(stay) : '') : words.quoteView({ quote, add }, lang);
    const providerOn = Boolean(paymentProviders.active());
    return { ...view, canCard: providerOn && Boolean(quote.cardPayable), canNote: !view.free && !quote.overflow };
  };

  /** Rule 4 — the server's quote for the whole stay. */
  function quote(req, res) {
    const out = judge(req.guest, req.body, res);
    if (out.answered) return out.answered;
    return publicHttp.ok(res, viewOf(out.quote, out.add, languageOf(req, req.guest.stay), req.guest.stay));
  }

  const lineOf = (add, totalCents, lang = 'fr', priced = null) => ({
    kind: 'party', title: words.wordsOf(lang).lineTitle, add, total: totalCents / 100, ...(priced ? overflowApi.lineExtra(priced) : {}),
  });

  /** Rules 9, 10 — the staff's push of an addition written, once the rows are. Best effort. */
  function tellStaff(guest, { count, totalCents, settled }) {
    const { stay } = guest;
    const card = bedsCardOf ? bedsCardOf(guest, 'fr') : null;
    Promise.resolve()
      .then(() => {
        const lodging = change().stayName(stay.id, 'fr') || lodgingName(stay);
        const text = words.pushOf({
          lodging, count, totalCents, settled, afterClose: Boolean(card && CLOSED_BEDS.includes(card.state)),
        });
        return push().sendToPref(PUSH_CHANNEL, { ...text, url: `/reservations/${stay.id}` });
      })
      .catch(() => {});
  }

  const noticeOf = (guest, { count, totalCents, settled }, lang) => {
    const card = bedsCardOf ? bedsCardOf(guest, lang) : null;
    return words.notice({
      count, totalCents, settled, bedsOpen: Boolean(card && !CLOSED_BEDS.includes(card.state)),
    }, lang);
  };

  /** A new quote withdraws the card order still awaited for this stay (the link lapses with it). */
  async function withdrawWaiting(stay, at) {
    for (const waiting of orders().listForStay(stay.id).filter((o) => o.status === 'awaiting_payment' && o.lines.some((l) => l.kind === 'party'))) {
      const moved = orders().markAbandoned(waiting.id, at);
      if (moved && waiting.paymentLinkId) {
        try { await payments().withdrawBasketLink(waiting.paymentLinkId); } catch { /* the link lapses within 30 minutes anyway */ }
      }
    }
  }

  async function cardOrder(req, res, { add, quote: priced, at, clientKey }) {
    const { stay } = req.guest;
    if (!paymentProviders.active()) return fail(res, refusal(409, 'CARD_UNAVAILABLE', 'cardToNote'));
    if (!priced.cardPayable) return fail(res, refusal(409, 'PARTY_NO_CARD', 'partyNoCard'));
    await withdrawWaiting(stay, at);
    const lang = languageOf(req, stay);
    let order;
    try {
      order = orders().create({
        reservationId: stay.id, sessionId: req.guest.session.id, payment: 'card', status: 'awaiting_payment', lines: [lineOf(add, priced.totalCents, lang, priced)], total: priced.totalCents / 100,
        heldUntil: new Date(at.getTime() + HOLD_MS).toISOString(), clientKey, collectAt: 'arrival', now: at,
      });
    } catch (err) {
      if (clientKey && err && err.code === 'SQLITE_CONSTRAINT_UNIQUE') return replay(res, orders().findByClientKey(req.guest.session.id, clientKey));
      throw err;
    }
    const host = guestHost();
    try {
      const link = await payments().basketLink(stay.id, {
        source: ORDER_SOURCE,
        ref: order.id,
        title: `Commande #${order.id}`,
        lines: [{ title: words.orderLineLabel({ add }, 'fr'), amountCents: priced.totalCents }],
      }, { redirectUrl: host ? `https://${host}/commande/${order.id}` : null });
      orders().setPaymentLink(order.id, link.linkId, link.url);
      return publicHttp.ok(res, { orderId: order.id, paymentUrl: link.url });
    } catch (err) {
      orders().markFailed(order.id, now());
      return fail(res, refusal((err && err.httpStatus) || 502, (err && err.error) || 'PAYMENT_UNAVAILABLE', 'cardUnavailable'));
    }
  }

  /** Rule 7 — a note or 0 € addition: the order row (idempotency, the guest's record) and the travellers are written in one transaction. */
  async function writeNow(req, res, { add, quote: priced, at, clientKey }) {
    const { guest } = req;
    const { stay } = guest;
    // A card order still awaited would be paid later and write the same travellers twice.
    await withdrawWaiting(stay, at);
    const lang = languageOf(req, stay);
    const free = priced.totalCents <= 0;
    let order = null;
    let result = null;
    try {
      db().transaction(() => {
        order = orders().create({
          reservationId: stay.id, sessionId: guest.session.id, payment: free ? 'none' : 'note', status: 'confirmed', lines: [lineOf(add, priced.totalCents, lang)], total: priced.totalCents / 100,
          clientKey, collectAt: 'arrival', now: at,
        });
        result = sdk.core.reservations.addTravellers(stay.id, add, { label: HISTORY_LABEL, acceptedTotalCents: priced.totalCents });
        if (result.status !== 200) throw ROLLBACK;
      })();
    } catch (err) {
      if (err === ROLLBACK) return coreRefusal(res, result);
      if (clientKey && err && err.code === 'SQLITE_CONSTRAINT_UNIQUE') return replay(res, orders().findByClientKey(guest.session.id, clientKey));
      throw err;
    }
    const facts = { count: words.totalOf(add), totalCents: priced.totalCents, settled: priced.inComplement === false ? 'balance' : 'arrival' };
    tellStaff(guest, facts);
    return publicHttp.ok(res, { written: true, orderId: order.id, notice: noticeOf(guest, facts, lang) });
  }

  /** The core's refusal of a write, in the guest's words. */
  function coreRefusal(res, result) {
    const body = (result && result.body) || {};
    if (body.code === 'PARTY_OVER_CAPACITY') return overCapacity(res, body);
    if (body.code === 'PRICE_CHANGED' || body.code === 'PRICE_ROSE') return fail(res, refusal(409, 'PARTY_QUOTE_STALE', 'partyQuoteStale'));
    return fail(res, refusal(409, 'PARTY_NOT_OFFERED', 'partyNotOffered'));
  }

  /** Rules 6, 7 — the addition: written at once (note, 0 €) or held for its card. */
  async function add(req, res) {
    const { guest, body } = req;
    const stay = guest.stay;
    const rawKey = req.get('Idempotency-Key');
    if (rawKey !== undefined && !CLIENT_KEY.test(rawKey)) return fail(res, invalid('invalidRequest'));
    const clientKey = rawKey || null;
    if (!isObject(body) || Object.keys(body).some((k) => !['add', 'payment', 'quotedTotalCents', 'overflowPersons'].includes(k))) return fail(res, invalid('invalidRequest'));
    if (!stay.demo && clientKey) {
      const earlier = orders().findByClientKey(guest.session.id, clientKey);
      if (earlier) return replay(res, earlier);
    }
    const out = judge(guest, { add: body.add, overflowPersons: body.overflowPersons }, res);
    if (out.answered) return out.answered;
    const { add: counts, quote: priced } = out;
    if (!Number.isInteger(body.quotedTotalCents) || body.quotedTotalCents < 0) return fail(res, invalid('invalidRequest'));
    if (body.quotedTotalCents !== priced.totalCents) return fail(res, refusal(409, 'PARTY_QUOTE_STALE', 'partyQuoteStale'), { quote: viewOf(priced, counts, languageOf(req, stay), stay) });
    const free = priced.totalCents <= 0;
    // Rule 35 — the overflow lodging is booked and paid by card only.
    if (priced.overflow && !priced.overflow.demo && body.payment !== 'card') return fail(res, invalid('choosePayment'));
    if (!free && !['card', 'note'].includes(body.payment)) return fail(res, invalid('choosePayment'));
    const at = now();
    const lang = languageOf(req, stay);
    if (stay.demo) {
      const settled = free || body.payment === 'note' ? 'arrival' : 'card';
      return publicHttp.ok(res, {
        written: true, demo: true, notice: noticeOf(guest, { count: words.totalOf(counts), totalCents: priced.totalCents, settled }, lang),
      });
    }
    if (!free && body.payment === 'card') return cardOrder(req, res, { add: counts, quote: priced, at, clientKey });
    return writeNow(req, res, { add: counts, quote: priced, at, clientKey });
  }

  /**
   * Rule 7 — the order's side of its paid card link, inside the payment's transaction: the travellers are judged and written again, the money booked as the arrival complement paid.
   * → `{ conflict: 'reason' }` | `{ overpaidCents, notify }` (`notify` is the push, sent once the transaction has committed).
   */
  function paid(order, { at, paidCents, paidDate, paidAt }) {
    const line = order.lines.find((l) => l.kind === 'party');
    if (line.overflowPersons > 0) return overflowApi.paid(order, line, { at, paidCents, paidDate, paidAt });
    const result = sdk.core.reservations.addTravellers(order.reservationId, line.add, {
      label: HISTORY_LABEL, paid: { amountCents: paidCents, paidDate, ref: order.id },
    });
    if (result.status !== 200) {
      const code = result.body && result.body.code;
      if (code === 'PARTY_OVER_CAPACITY') return { conflict: 'capacité atteinte entre-temps, voyageurs non ajoutés' };
      if (code === 'PRICE_ROSE') return { conflict: 'prix augmenté avant le paiement, voyageurs non ajoutés' };
      return { conflict: 'voyageurs non ajoutés (séjour modifié), à rembourser' };
    }
    orders().setCollectAt(order.id, 'arrival');
    orders().markPaid(order.id, {
      now: at, paidAt: paidAt || at.toISOString(), deliverAt: null, deliverMoved: false,
    });
    const stay = stays().byId(order.reservationId);
    return {
      overpaidCents: Math.max(0, paidCents - result.addedCents),
      notify: () => tellStaff({ stay, mode: 'stay' }, { count: words.totalOf(line.add), totalCents: result.addedCents, settled: 'card' }),
    };
  }

  return { read, quote, add, paid };
}

module.exports = { buildPartyController, ORDER_SOURCE, PUSH_CHANNEL };
