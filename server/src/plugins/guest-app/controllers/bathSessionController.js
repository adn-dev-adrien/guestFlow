/**
 * « Mon bain » — what a guest of an outside bath session reads and does (specs/guest-app/guest-app-bath-session-access.md rules 2, 5-19): the link, `/me`, the
 * « Ma séance » card, the gate, the shop whose items are delivered during the session only, the orders and « Prolonger d'une heure ».
 *
 * A session guest is `req.guest = { kind: 'session', session, token, stay: null, window, lodging: <the bath space>, mode: 'before' | 'session' | 'ended', booking }`.
 * Every number, state and time the app prints is computed here (« Fat backend »): the state of the bath, the countdown's base, the delivery times, the extension's price.
 */

const sdk = require('../../sdk');
const registry = require('../../sdk/registry');
const comeToEstate = require('../comeToEstate');
const gate = require('../gate');
const { DEMO_GATE_CODE } = require('../demoStay');
const labels = require('../orderLabels');
const { isNight } = require('../sun');
const { languageOf } = require('../language');
const { fail, refusal } = require('../refusals');
const { isObject, positiveInt, invalid } = require('./inputShape');
const { cardOn, shownModules, tilesOf } = require('../bathModules');
const { resolveVisit } = require('../visitResolver');
const { sessionLinkUrl } = require('../qrPoster');
const { deliveryAfterPayment, deliveryPicker, deliveryTimes, absenceNotice } = require('../serviceHours');

const publicHttp = sdk.coreModule('publicHttp');
const paymentProviders = sdk.coreModule('paymentProviders');
const { toParisIso } = sdk.coreModule('stayWindow');

const ORDER_SOURCE = 'guestOrder';
const HOLD_MS = 30 * 60 * 1000;
const EXTEND_CUTOFF_MS = 15 * 60 * 1000;
const MIN_EXTEND_CARD_MINUTES = 3;
const MAX_LINES = 20;
const CLIENT_KEY = /^[A-Za-z0-9._:-]{8,100}$/;
const EXTENSION_KIND = 'extension';
const REFRESH_MS = 10 * 1000;

const isText = (v) => typeof v === 'string' && v.trim() !== '' && v.length <= 120;

const clock = (hhmm, lang) => labels.timeLabel(hhmm, lang);
const rangeOf = (booking, lang) => `${clock(booking.start, lang)}–${clock(booking.end, lang)}`;

/** « Dans 2 h 15 » / « In 2 h 15 »: the countdown's words (the app ticks from `seconds`). */
function countdownLabel(seconds, lang) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const parts = h ? `${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}` : `${m} min`;
  return lang === 'en' ? `In ${parts}` : `Dans ${parts}`;
}

// Rule 18 — the guest app never says « note » or « séjour »: an order paid on the spot reads « À régler sur place ».
const PAY_WORDS = Object.freeze({
  fr: { onSite: 'Régler sur place', dueOnSite: 'À régler sur place', free: 'Offerte', closed: 'Les commandes sont closes.' },
  en: { onSite: 'Pay on site', dueOnSite: 'To pay on site', free: 'Complimentary', closed: 'Orders are closed.' },
});

const STATE_LABELS = Object.freeze({
  fr: { upcoming: 'À venir', heating: 'En chauffe', ready: 'Prêt', running: 'En cours', over: 'Terminée' },
  en: { upcoming: 'Coming up', heating: 'Heating', ready: 'Ready', running: 'Under way', over: 'Finished' },
});

const EXTEND_WORDS = Object.freeze({
  fr: { action: 'Prolonger d’une heure', until: (end) => `jusqu’à ${end}` },
  en: { action: 'Add one more hour', until: (end) => `until ${end}` },
});

/** The state of the bath, read from the booking and the clock — never from the client's own. */
function stateOf(booking, window, at) {
  if (at >= window.sessionEnd) return 'over';
  if (at < window.sessionStart) return booking.ignitionDoneAt ? 'heating' : 'upcoming';
  return booking.arrivedAt ? 'running' : 'ready';
}

function buildBathSessionController({
  sessions, sessionLinks, bathSpaces, orders, items, serviceHours, guestSession, access, payments, push, guestHost, maxOrderTotal, settingsStore, now,
  appName = () => null, readGateUrl = gate.keyUrlOf, mediaPath = () => null, translator = null, db,
  demoOrders = () => null, demoCommands = () => null, demoBlock = () => ({}), destination: destinationOf = () => null, arrivalSignalOf = () => null,
  suggestions = (resourceId) => sdk.coreModule('suggestedArticles').resolve({ context: { kind: 'resource', id: resourceId }, customerContext: 'external' }), onlineEstateCards = () => 0,
}) {
  const unknownCode = (res) => fail(res, refusal(404, 'CODE_NOT_FOUND', 'unknownCode'));
  const offer = () => access();

  // ---------------------------------------------------------------- the link (rules 2, 7, 8)
  const answer = (res, { mode, space, opensAt }) => publicHttp.ok(res, {
    kind: 'session', mode, lodging: { id: space.propertyId, name: space.name, slug: '' }, ...(opensAt ? { opensAt: opensAt.toISOString() } : {}), ...(mode === 'ended' ? { ended: true } : {}),
  });

  function open(req, res) {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const link = isText(body.sessionToken) ? sessionLinks().findLiveByToken(body.sessionToken) : null;
    const booking = link && offer() ? offer().sessionOf(link.resourceBookingId) : null;
    const space = booking && bathSpaces().findEnabled(booking.resourceId);
    const at = now();
    const resolved = space ? resolveVisit(booking, at) : null;
    if (!resolved) return unknownCode(res);
    const opensAt = resolved.mode === 'before' ? resolved.window.start : null;
    const current = guestSession.load(req);
    if (current && current.kind === 'session' && current.session.resourceBookingId === booking.bookingId && current.mode === resolved.mode) {
      guestSession.setCookie(res, current.token, new Date(current.session.expiresAt));
      return answer(res, { mode: resolved.mode, space, opensAt });
    }
    const expiresAt = resolved.mode === 'before' ? resolved.window.start : (resolved.mode === 'session' ? resolved.window.end : new Date(at.getTime() + 24 * 60 * 60 * 1000));
    const { token, session } = sessions().create({
      resourceBookingId: booking.bookingId, mode: resolved.mode, origin: 'link', stayLinkId: link.id, expiresAt, now: at,
    });
    guestSession.setCookie(res, token, new Date(session.expiresAt));
    return answer(res, { mode: resolved.mode, space, opensAt });
  }

  // ---------------------------------------------------------------- modules
  function itemsOf(space, at, lang) {
    const lines = suggestions(space.resourceId);
    const tr = translator ? translator(lang) : null;
    return lines.flatMap((line) => {
      const id = Number(String(line.articleRef).split(':')[1]);
      const found = String(line.articleRef).startsWith('option:') ? items().get('option', id) : null;
      if (!found || Number(found.item.sold) !== 1 || Number(found.item.soldOut) === 1 || Number(found.item.stockTracked) === 1) return [];
      const title = (tr && tr.optionTitle(id, found.core.title)) || found.core.title;
      return [{ id, title, line, found }];
    });
  }

  const factsOf = (space, at) => ({
    gateAccess: registry.isLive(gate.GATE_PLUGIN),
    soldItems: itemsOf(space, at, 'fr').length,
    bookletPages: bathSpaces().publishedPages(space.resourceId),
    contactCount: space.contacts.length,
    onlineEstateCards: onlineEstateCards(),
    destination: Boolean(destinationOf()),
  });

  const shownFor = (guest, lang = 'fr') => shownModules(guest.lodging.modules, factsOf(guest.lodging, now()), guest.mode, lang);
  const shownKeysOf = (req) => shownFor(req.guest).map((m) => m.key);

  // ---------------------------------------------------------------- « Ma séance »
  const dayLabel = (date, lang) => labels.dayLabel(date, lang);

  /** The hour after the session, judged on the real planning — for a demo session (specs/guest-app/guest-app-demo-mode.md rule 30) given the fictitious session instead of a booking id. */
  const quoteExtension = (guest) => offer().extendQuote(guest.demo ? { session: guest.booking, now: now() } : { bookingId: guest.booking.bookingId, now: now() });

  /**
   * Rule 19 — the minutes a card link of an extension may live: it lapses at the cutoff (end − 15 min) so that a payment can never land after it
   * (refuse rather than refund); under MIN_EXTEND_CARD_MINUTES the hour is paid on site only.
   */
  const extendCardMinutes = (guest) => Math.min(HOLD_MS / 60000, Math.floor((guest.window.sessionEnd.getTime() - EXTEND_CUTOFF_MS - now().getTime()) / 60000));
  const extendCardOn = (guest) => Boolean(paymentProviders.active()) && extendCardMinutes(guest) >= MIN_EXTEND_CARD_MINUTES;

  function extendOffer(guest, lang) {
    const W = EXTEND_WORDS[lang] || EXTEND_WORDS.fr;
    const quoted = quoteExtension(guest);
    if (!quoted.ok) return { offered: false, reason: quoted.code };
    return {
      offered: true, label: W.action, until: W.until(clock(quoted.endTime, lang)), priceCents: quoted.totalCents, priceLabel: labels.priceLabel(quoted.totalCents / 100, lang), endTime: quoted.endTime,
    };
  }

  function cardOf(guest, lang) {
    const { booking, window } = guest;
    const at = now();
    const state = stateOf(booking, window, at);
    const toStart = Math.round((window.sessionStart.getTime() - at.getTime()) / 1000);
    const space = guest.lodging;
    const W = STATE_LABELS[lang] || STATE_LABELS.fr;
    const signal = arrivalSignalOf(guest, at, lang);
    return {
      resourceName: booking.resourceName,
      date: booking.date,
      dayLabel: dayLabel(booking.date, lang),
      startsAt: toParisIso(window.sessionStart),
      endsAt: toParisIso(window.sessionEnd),
      timeLabel: rangeOf(booking, lang),
      people: booking.people,
      state,
      stateLabel: W[state],
      serverNow: at.toISOString(),
      ...(state === 'upcoming' || state === 'heating' ? { countdown: { seconds: toStart, label: countdownLabel(toStart, lang) } } : {}),
      extend: guest.mode === 'ended' || state === 'over' ? { offered: false, reason: 'ENDED' } : extendOffer(guest, lang),
      ...withEstate(estateCardOf(guest, state, at, lang)),
      ...(signal ? { arrivalSignal: signal } : {}),
    };
  }

  // Rule 10bis — the card rides « Ma séance », read again every minute, so it leaves when the session ends or 2 h after the arrival with the app left open.
  const withEstate = (card) => (card ? { comeToEstate: card } : {});

  /** specs/guest-app/guest-app-bath-session-access.md rule 10bis — « Venir au domaine », or null; a demo session shows it in its before-arrival moment only. */
  function estateCardOf(guest, state, at, lang) {
    if (guest.mode === 'ended' || state === 'over') return null;
    if (!cardOn(guest.lodging.modules)) return null;
    const destination = destinationOf();
    if (!destination) return null;
    const { booking, window } = guest;
    const shows = guest.demo
      ? guest.session.demoMoment === 'preArrival'
      : comeToEstate.sessionCardShows({
        date: booking.date, sessionEnd: window.sessionEnd, at, arrivedAt: booking.arrivedAt,
      });
    return shows ? comeToEstate.cardView(destination, lang) : null;
  }

  function gateStateOf(guest, lang) {
    // Demo mode rule 31 — the fictitious gate: a keypad code in the app, the key of no session is read or listed.
    if (guest.demo) return guest.mode === 'session' ? { state: 'demo', code: DEMO_GATE_CODE } : { state: 'outside' };
    const state = guest.mode === 'session' ? gate.gateState({ mode: 'stay', reservationId: `session-${guest.booking.bookingId}` }, readGateUrl) : { state: 'outside' };
    return { ...state, ...(gate.stateLabel(state.state, lang) ? { stateLabel: gate.stateLabel(state.state, lang) } : {}) };
  }

  // The establishment's name is the one `/me` already carries (the Studio's name, else the company's).
  const ENDED_WORDS = Object.freeze({
    fr: { thanks: (name) => `Merci pour votre passage au ${name}. Revenez quand vous voulez, nous serons ravis de vous retrouver.`, gift: 'Offrir un bon cadeau', book: 'Réserver une autre séance' },
    en: { thanks: (name) => `Thank you for visiting ${name}. Come back whenever you like, we would be delighted to see you again.`, gift: 'Give a gift voucher', book: 'Book another session' },
  });

  function me(req, res) {
    const { guest } = req;
    const lang = languageOf(req, null);
    const at = now();
    const shown = shownFor(guest, lang);
    const tiles = tilesOf(shown).map((tile) => {
      if (tile.key !== 'gate') return tile;
      const state = gateStateOf(guest, lang);
      return {
        ...tile, state: state.state, ...(state.url ? { url: state.url } : {}), ...(state.code ? { code: state.code } : {}), ...(state.stateLabel ? { stateLabel: state.stateLabel } : {}),
      };
    });
    const card = cardOf(guest, lang);
    const toEstate = estateCardOf(guest, card.state, at, lang);
    const words = ENDED_WORDS[lang] || ENDED_WORDS.fr;
    return publicHttp.ok(res, {
      kind: 'session',
      mode: guest.mode,
      appName: String(appName() || '').trim(),
      lodging: { id: guest.lodging.propertyId, name: guest.lodging.name, slug: '' },
      language: lang,
      isNight: isNight(at),
      tiles,
      ...(guest.demo ? demoBlock(guest) : {}),
      guest: { firstName: guest.booking.firstName },
      session: card,
      ...(toEstate ? { comeToEstate: toEstate } : {}),
      ...(guest.mode === 'before' ? { opensAt: guest.window.start.toISOString() } : {}),
      ...(guest.mode === 'ended' ? {
        ended: {
          thanks: words.thanks(String(appName() || '').trim() || guest.lodging.name),
          actions: [
            ...(guest.lodging.giftUrl ? [{ key: 'gift', label: words.gift, url: guest.lodging.giftUrl }] : []),
            ...(guest.lodging.bookUrl ? [{ key: 'book', label: words.book, url: guest.lodging.bookUrl }] : []),
          ],
        },
      } : {}),
    });
  }

  function sessionRead(req, res) {
    return publicHttp.ok(res, cardOf(req.guest, languageOf(req, null)));
  }

  function lodging(req, res) {
    const { guest } = req;
    const lang = languageOf(req, null);
    const shown = shownFor(guest, lang);
    const has = (key) => shown.some((m) => m.key === key);
    const heroPath = mediaPath(guest.lodging.heroMediaId);
    return publicHttp.ok(res, {
      name: guest.lodging.name,
      heroUrl: heroPath ? `/uploads/${heroPath}` : null,
      modules: shown,
      contacts: has('contacts') ? guest.lodging.contacts : [],
    });
  }

  function gateRead(req, res) {
    if (!gate.gateLive()) return res.status(404).json({ error: 'PLUGIN_INACTIVE', plugin: gate.GATE_PLUGIN });
    if (!shownKeysOf({ guest: { ...req.guest, mode: 'session' } }).includes('gate')) return fail(res, refusal(404, 'MODULE_OFF', 'moduleOff'));
    const state = gateStateOf(req.guest, languageOf(req, null));
    return publicHttp.ok(res, { state: state.state, ...(state.url ? { url: state.url } : {}), ...(state.code ? { code: state.code } : {}) });
  }

  // ---------------------------------------------------------------- the shop (rules 15-18)
  const ordersOpen = (guest) => guest.mode !== 'ended' && now() < guest.window.sessionEnd;

  /** The stay clock of rule 41 read on the session: `check-in` = the start, `check-out` = the end. */
  const pseudoStayOf = (booking) => ({
    startDate: booking.date, endDate: booking.date, checkInTime: booking.start, checkOutTime: booking.end,
  });

  const scheduleOf = (at) => serviceHours().scheduleFor(null, { from: toParisIso(at).slice(0, 10) });

  // Rule 10 bis of specs/options/option-day-evening-prices.md — an option priced by moment is listed at the price of the session's slot (the guest knows it); only a session the engine cannot
  // read (the demo) keeps « dès <lowest> ».
  function exactUnitCents(guest, entry) {
    if (!entry.line.fromPrice || guest.demo || !guest.booking) return null;
    const exact = offer().priceLines({ lines: [{ articleRef: `option:${entry.id}`, quantity: 1 }], bookingId: guest.booking.bookingId });
    return exact.ok && exact.lines[0] ? exact.lines[0].totalCents : null;
  }

  const absenceAt = (guest, at, lang) => absenceNotice({
    now: at, stay: pseudoStayOf(guest.booking), schedule: scheduleOf(at), lang,
  });
  const awayClosed = (guest) => Boolean((absenceAt(guest, now(), 'fr') || {}).closed);
  const awayRefusal = () => refusal(409, 'SHOP_CLOSED', 'shopClosedUntilDeparture');

  function shopItemView(entry, lang, unitCents = null) {
    const { id, title, line, found } = entry;
    const cents = unitCents != null ? unitCents : line.unitCents;
    const from = line.fromPrice && unitCents == null;
    const item = found.item;
    const path = item.mediaId ? mediaPath(item.mediaId) : null;
    const short = (lang === 'en' && item.shortDescriptionEn) || item.shortDescriptionFr || null;
    return {
      kind: 'option',
      id,
      title,
      shortDescription: short,
      imageUrl: path ? `/uploads/${path}` : null,
      price: cents / 100,
      priceLabel: from ? labels.fromPriceLabel(cents / 100, lang) : labels.priceLabel(cents / 100, lang),
      ...(from ? { fromPrice: true } : {}),
      priceUnitLabel: null,
      maxQuantity: Math.min(Number(item.maxQuantity) || 10, Number(line.max) || 10),
      needsStaff: Number(item.needsStaff) === 1,
    };
  }

    function shopRead(req, res) {
    const { guest } = req;
    const lang = languageOf(req, null);
    const W = PAY_WORDS[lang] || PAY_WORDS.fr;
    const open = ordersOpen(guest);
    const at = now();
    // specs/pricing/hourly-absences.md rules 12bis-12ter — the shop says from when the articles are available, or is closed until the end of the session.
    const away = open ? absenceAt(guest, at, lang) : null;
    const list = itemsOf(guest.lodging, at, lang).map((entry) => ({
      ...shopItemView(entry, lang, exactUnitCents(guest, entry)), ...(away && away.closed ? { unavailableReason: lang === 'en' ? 'Shop closed' : 'Boutique fermée' } : {}),
    }));
    return publicHttp.ok(res, {
      open,
      ...(open ? {} : { closedReason: W.closed }),
      orderCollection: 'session',
      noteLabel: W.onSite,
      service: away || { openNow: true },
      canPayCard: open && Boolean(paymentProviders.active()),
      canPayNote: open,
      categories: list.length ? [{ name: lang === 'en' ? 'Drinks and more' : 'À savourer', items: list }] : [],
    });
  }

  /** Rule 16 — the delivery times of the cart: the session's own, on the 30-minute grid, the lead and the service hours judged by the stay's own helper. */
  function deliverySlots(req, res) {
    const { guest } = req;
    const lang = languageOf(req, null);
    const body = req.body;
    if (!isObject(body) || Object.keys(body).some((k) => k !== 'lines') || !Array.isArray(body.lines) || !body.lines.length || body.lines.length > MAX_LINES) return fail(res, invalid('invalidCart'));
    if (body.lines.some((l) => !isObject(l) || l.kind !== 'option' || !positiveInt(l.id))) return fail(res, invalid('invalidLine'));
    const at = now();
    const sold = new Map(itemsOf(guest.lodging, at, lang).map((e) => [e.id, e]));
    const staff = body.lines.map((l) => sold.get(l.id)).filter((e) => e && Number(e.found.item.needsStaff) === 1);
    const asked = { mode: 'delivery', question: lang === 'en' ? 'When should we bring it?' : 'Pour quand ?' };
    if (!staff.length) return publicHttp.ok(res, { needed: false, asap: null, days: [], ...asked });
    const leadMinutes = Math.max(...staff.map((e) => Number(e.found.item.leadMinutes) || 0));
    const session = { now: at, stay: pseudoStayOf(guest.booking), schedule: scheduleOf(at), lang };
    const notice = absenceNotice(session);
    if (notice && notice.closed) return publicHttp.ok(res, { needed: false, asap: null, days: [], ...asked });
    return publicHttp.ok(res, { needed: true, ...asked, ...deliveryPicker({ ...session, leadMinutes }), ...(notice ? { bannerLabel: notice.bannerLabel } : {}) });
  }

  // ---------------------------------------------------------------- the cart and the orders
  function linesError(body, { withPayment }) {
    const allowed = withPayment ? ['lines', 'deliverAt', 'payment', 'returnPath'] : ['lines', 'deliverAt'];
    if (!isObject(body) || Object.keys(body).some((k) => !allowed.includes(k))) return invalid('invalidRequest');
    if (!Array.isArray(body.lines) || !body.lines.length) return invalid('emptyCart');
    if (body.lines.length > MAX_LINES) return invalid('invalidCart');
    const bad = body.lines.some((l) => !isObject(l) || l.kind !== 'option' || !positiveInt(l.id) || !positiveInt(l.quantity) || Object.keys(l).some((k) => !['kind', 'id', 'quantity'].includes(k)));
    if (bad) return invalid('invalidLine');
    if (new Set(body.lines.map((l) => l.id)).size !== body.lines.length) return invalid('duplicateLine');
    if (body.deliverAt !== undefined && body.deliverAt !== null && (typeof body.deliverAt !== 'string' || !Number.isFinite(Date.parse(body.deliverAt)))) return invalid('invalidDeliverAt');
    if (withPayment && !['card', 'note', 'none'].includes(body.payment)) return invalid('invalidPayment');
    return null;
  }

  /** The cart judged: each line against what the shop sells, priced by the engine, the delivery time against the session (rule 16). */
  function quoteOf(guest, body, lang) {
    const at = now();
    const sold = new Map(itemsOf(guest.lodging, at, lang).map((e) => [e.id, e]));
    const judged = body.lines.map((asked) => {
      const entry = sold.get(asked.id);
      if (!entry) return { asked, unavailable: true, title: null };
      const max = Math.min(Number(entry.found.item.maxQuantity) || 10, Number(entry.line.max) || 10);
      if (asked.quantity > max) throw refusal(400, 'ORDER_LIMIT', 'maxQuantity', { max, title: entry.title });
      return { asked, entry, title: entry.title };
    });
    const available = judged.filter((l) => !l.unavailable);
    const priced = available.length ? offer().priceLines({ lines: available.map((l) => ({ articleRef: `option:${l.asked.id}`, quantity: l.asked.quantity })), ...(guest.demo || !guest.booking ? {} : { bookingId: guest.booking.bookingId }) }) : { ok: true, totalCents: 0, lines: [] };
    if (!priced.ok) {
      const refused = available.find((l) => `option:${l.asked.id}` === priced.articleRef);
      return { refusal: refusal(409, 'ITEM_UNAVAILABLE', 'sessionItemNotBillable', { title: (refused || available[0]).title }) };
    }
    const byRef = new Map(priced.lines.map((l) => [l.articleRef, l.totalCents]));
    const staff = available.filter((l) => Number(l.entry.found.item.needsStaff) === 1);
    const needsDelivery = staff.length > 0;
    const leadMinutes = staff.length ? Math.max(...staff.map((l) => Number(l.entry.found.item.leadMinutes) || 0)) : 0;
    let deliverAt = null;
    let deliverAtValid = true;
    let outsideSession = false;
    if (needsDelivery && body.deliverAt) {
      const ms = Date.parse(body.deliverAt);
      const times = deliveryTimes({
        now: at, stay: pseudoStayOf(guest.booking), leadMinutes, schedule: scheduleOf(at),
      }).map((moment) => moment.at);
      deliverAtValid = times.includes(ms);
      outsideSession = !deliverAtValid && (ms < guest.window.sessionStart.getTime() || ms >= guest.window.sessionEnd.getTime());
      if (deliverAtValid) deliverAt = new Date(ms).toISOString();
    }
    const total = priced.totalCents / 100;
    const lines = judged.map((l) => {
      const cents = l.unavailable ? 0 : (byRef.get(`option:${l.asked.id}`) || 0);
      const view = {
        kind: 'option', id: l.asked.id, title: l.title, quantity: l.asked.quantity, unitPrice: l.unavailable ? 0 : (exactUnitCents(guest, l.entry) != null ? exactUnitCents(guest, l.entry) : l.entry.line.unitCents) / 100, total: cents / 100,
        totalLabel: labels.priceLabel(cents / 100, lang), ...(l.unavailable ? { unavailable: true, unavailableReason: lang === 'en' ? 'No longer available' : 'Plus disponible' } : {}),
      };
      return { ...view, label: l.title && labels.lineLabel(view, lang) };
    });
    return {
      judged, priced, deliverAt, outsideSession, needsDelivery,
      quote: {
        lines, total, totalLabel: labels.priceLabel(total, lang), needsDelivery, ...(needsDelivery ? { deliverAt, ...(body.deliverAt && !deliverAtValid ? { deliverAtUnavailable: true } : {}) } : {}),
      },
    };
  }

  const closedRefusal = () => refusal(409, 'SHOP_CLOSED', 'sessionOrdersClosed');
  const outsideRefusal = (guest, lang) => refusal(409, 'DELIVERY_OUTSIDE_SESSION', 'sessionOutside', { range: rangeOf(guest.booking, lang) });

  const guarded = (handler) => async (req, res) => {
    try {
      return await handler(req, res);
    } catch (err) {
      if (err && err.status && err.code) return fail(res, err);
      throw err;
    }
  };

  const quote = guarded((req, res) => {
    const error = linesError(req.body, { withPayment: false });
    if (error) return fail(res, error);
    if (!ordersOpen(req.guest)) return fail(res, closedRefusal());
    if (awayClosed(req.guest)) return fail(res, awayRefusal());
    const lang = languageOf(req, null);
    const out = quoteOf(req.guest, req.body, lang);
    if (out.refusal) return fail(res, out.refusal);
    return publicHttp.ok(res, out.quote);
  });

  const snapshot = (out) => out.quote.lines.filter((l) => !l.unavailable).map((l) => {
    const { label, ...kept } = l;
    const entry = out.judged.find((j) => j.asked && j.asked.id === l.id);
    return { ...kept, ...(entry && entry.entry && Number(entry.entry.found.item.needsStaff) === 1 ? { needsStaff: true } : {}) };
  });

  const lodgingLabel = (guest) => `${guest.booking.resourceName} · ${guest.booking.start}–${guest.booking.end}`;

  /** Rule 21 (and the « Commande client » push) — the staff who subscribed are told; best effort. */
  function notifyStaff(order, booking, { conflict = false, reason = 'payée, mais plus possible : à rembourser' } = {}) {
    const text = labels.pushText(order, { lodging: `${booking.resourceName} · ${booking.start}–${booking.end}`, firstName: booking.firstName, now: now() })
      .replace('(sur la note)', '(à régler sur place)');
    Promise.resolve()
      .then(() => push().sendToPref('guest-orders', {
        title: conflict ? 'Commande client à rembourser' : `Commande client #${order.id}`,
        body: conflict ? `${text} — ${reason}` : text,
        url: `/commandes-app?order=${order.id}`,
      }))
      .catch(() => {});
  }

  const historyOf = (order, { paid = false } = {}) => `Commande client #${order.id}${paid ? ' — payée par carte' : ''}`;

  const saleLinesOf = (order) => order.lines.filter((l) => l.kind === 'option').map((l) => ({ articleRef: `option:${l.id}`, quantity: l.quantity }));

  /** The booking's own lines written for an order: options as lines, an extension as the engine's priced hour. */
  function commit(order, { paid = null } = {}) {
    const booking = offer().sessionOf(order.resourceBookingId);
    if (!booking) return { ok: false, code: 'NOT_FOUND' };
    const isExtension = order.lines.some((l) => l.kind === EXTENSION_KIND);
    if (isExtension) {
      const hour = order.lines.find((l) => l.kind === EXTENSION_KIND);
      return offer().extend({
        bookingId: order.resourceBookingId, paid, fromEnd: hour.fromEnd || null, now: now(),
      });
    }
    return offer().addLines({
      bookingId: order.resourceBookingId, lines: saleLinesOf(order), paid, history: historyOf(order, { paid: Boolean(paid) }), now: now(),
    });
  }

  function replay(res, order) {
    // An on-site order withdrawn after its commit was refused is not an answer to confirm: the same key cannot buy it again.
    if (order.payment !== 'card' && order.status === 'cancelled') return fail(res, refusal(409, 'ORDER_KEY_SPENT', 'orderKeySpent'));
    if (order.payment === 'card') {
      const waiting = order.status === 'awaiting_payment';
      const live = waiting && order.heldUntil && new Date(order.heldUntil) > now();
      if (live && order.paymentUrl) return publicHttp.ok(res, { orderId: order.id, paymentUrl: order.paymentUrl });
      if (['paid', 'delivered'].includes(order.status)) return publicHttp.ok(res, { orderId: order.id, status: order.status });
      return fail(res, refusal(409, 'ORDER_KEY_SPENT', 'orderKeySpent'));
    }
    return publicHttp.ok(res, { orderId: order.id, status: 'confirmed' });
  }

  const isUniqueClash = (err) => Boolean(err && err.code === 'SQLITE_CONSTRAINT_UNIQUE');

  /** The VAT of a line as the engine bills it: an option's by its article, the extension hour's by the booking's. */
  function vatRateOf(line, bookingId) {
    if (line.kind === EXTENSION_KIND) return Number(offer().extendQuote({ bookingId, now: now() }).vatRate) || 0;
    const priced = offer().priceLines({ lines: [{ articleRef: `option:${line.id}`, quantity: line.quantity }] });
    return priced.ok && priced.lines[0] ? Number(priced.lines[0].vatRate) || 0 : 0;
  }

  /** Pays an order: « Régler sur place » is written to the booking at once; a card order waits for its payment link. */
  async function settle(req, res, { guest, lines, total, deliverAt, payment, clientKey, lang, extension = false }) {
    const sessionId = guest.session.id;
    const at = now();
    const free = total <= 0;
    const bookingId = guest.booking.bookingId;
    if (free || payment === 'note') {
      let order = null;
      try {
        order = orders().create({
          resourceBookingId: bookingId, sessionId, payment: free ? 'none' : 'note', status: 'confirmed', lines, total, deliverAt, clientKey, now: at,
        });
      } catch (err) {
        if (clientKey && isUniqueClash(err)) return replay(res, orders().findByClientKey(sessionId, clientKey));
        throw err;
      }
      const written = commit(order);
      if (!written.ok) {
        // Nothing reached the booking: the order that stood for it is withdrawn, so no staff list and no guest list shows it.
        orders().cancelByOperator(order.id, { now: now() });
        return fail(res, extension ? extendRefusal(written.code) : refusal(409, 'ITEM_UNAVAILABLE', 'itemGone'));
      }
      notifyStaff(order, guest.booking);
      return publicHttp.ok(res, { orderId: order.id, status: 'confirmed' });
    }
    if (!paymentProviders.active() || (extension && !extendCardOn(guest))) return fail(res, refusal(409, 'CARD_UNAVAILABLE', 'cardToOnSite'));
    const holdMs = extension ? extendCardMinutes(guest) * 60000 : HOLD_MS;
    let order;
    try {
      order = orders().create({
        resourceBookingId: bookingId, sessionId, payment: 'card', status: 'awaiting_payment', lines, total, deliverAt, heldUntil: new Date(at.getTime() + holdMs).toISOString(), clientKey, now: at,
      });
    } catch (err) {
      if (clientKey && isUniqueClash(err)) return replay(res, orders().findByClientKey(sessionId, clientKey));
      throw err;
    }
    const host = guestHost();
    try {
      const link = await payments().saleLink({
        source: ORDER_SOURCE, ref: String(order.id), title: `Commande #${order.id}`, amountCents: Math.round(total * 100), validityMinutes: holdMs / 60000,
        items: lines.filter((l) => l.total > 0).map((l) => ({ title: l.title, quantity: l.quantity, totalCents: Math.round(l.total * 100), vatRatePercent: vatRateOf(l, bookingId) })),
      }, { redirectUrl: host ? `https://${host}/commande/${order.id}` : null });
      orders().setPaymentLink(order.id, link.linkId, link.url);
      return publicHttp.ok(res, { orderId: order.id, paymentUrl: link.url });
    } catch (err) {
      orders().markFailed(order.id, now());
      return fail(res, refusal((err && err.httpStatus) || 502, (err && err.error) || 'PAYMENT_UNAVAILABLE', 'cardUnavailable'));
    }
  }

  /**
   * Demo mode rules 29-30 — an order judged like a real one, then answered as a confirmed one written nowhere: no `guest_orders` row, no line on a booking's document, no payment link, no resource
   * booking, no push. A card order needs an active provider, like the real path (`CARD_UNAVAILABLE`). The guard sits before the first side effect of `settle`.
   */
  function simulate(res, guest, {
    lines, total, deliverAt, payment, clientKey,
  }, afterwards = () => {}) {
    const free = total <= 0;
    if (!free && payment === 'card' && !paymentProviders.active()) return fail(res, refusal(409, 'CARD_UNAVAILABLE', 'cardToOnSite'));
    const simulated = demoOrders().add(guest.session.id, {
      resourceBookingId: null, payment: free ? 'none' : payment, status: 'confirmed', lines, total, deliverAt, clientKey, createdAt: now().toISOString(), deliverMoved: 0, amendmentsJson: null,
    });
    afterwards();
    return publicHttp.ok(res, { orderId: simulated.id, status: 'confirmed', demo: true });
  }

  const create = guarded(async (req, res) => {
    const error = linesError(req.body, { withPayment: true });
    if (error) return fail(res, error);
    const rawKey = req.get('Idempotency-Key');
    if (rawKey !== undefined && !CLIENT_KEY.test(rawKey)) return fail(res, invalid('invalidRequest'));
    const clientKey = rawKey || null;
    const { guest } = req;
    const lang = languageOf(req, null);
    // Demo mode rule 29 — a replayed key answers the simulated order it made.
    if (guest.demo && clientKey) {
      const simulated = demoOrders().findByClientKey(guest.session.id, clientKey);
      if (simulated) return publicHttp.ok(res, { orderId: simulated.id, status: 'confirmed', demo: true });
    }
    const earlier = clientKey && !guest.demo ? orders().findByClientKey(guest.session.id, clientKey) : null;
    if (earlier) return replay(res, earlier);
    if (!ordersOpen(guest)) return fail(res, closedRefusal());
    if (awayClosed(guest)) return fail(res, awayRefusal());
    const out = quoteOf(guest, req.body, lang);
    if (out.refusal) return fail(res, out.refusal);
    if (out.quote.lines.some((l) => l.unavailable)) return fail(res, refusal(409, 'ITEM_UNAVAILABLE', 'itemGone'), { quote: out.quote });
    if (out.needsDelivery && !out.deliverAt) {
      if (req.body.deliverAt && out.outsideSession) return fail(res, outsideRefusal(guest, lang), { quote: out.quote });
      return fail(res, req.body.deliverAt ? refusal(409, 'DELIVERY_TIME_UNAVAILABLE', 'deliveryGone') : invalid('chooseDelivery'), { quote: out.quote });
    }
    const total = out.quote.total;
    const ceiling = Number(maxOrderTotal()) || 500;
    if (total > ceiling) return fail(res, refusal(400, 'ORDER_LIMIT', 'maxTotal', { amount: labels.priceLabel(ceiling, lang) }));
    if (total > 0 && req.body.payment === 'none') return fail(res, invalid('choosePayment'));
    if (guest.demo) return simulate(res, guest, { lines: snapshot(out), total, deliverAt: out.deliverAt, payment: req.body.payment, clientKey });
    return settle(req, res, {
      guest, lines: snapshot(out), total, deliverAt: out.deliverAt, payment: req.body.payment, clientKey, lang,
    });
  });

  // ---------------------------------------------------------------- the orders the guest reads
  function orderView(stored, lang, booking) {
    const T = labels.textOf(lang);
    const order = labels.inLanguage(stored, translator ? translator(lang) : null);
    const chip = labels.deliveryChip(order, lang);
    const promised = labels.promiseOf(order, { lodging: booking ? booking.resourceName : '', now: now(), lang, session: true });
    const notices = [];
    if (order.status === 'paid_conflict') notices.push(order.lines.some((l) => l.kind === EXTENSION_KIND) ? T.extensionConflict : T.conflict);
    if (order.deliverMoved && ['paid', 'confirmed'].includes(order.status)) notices.push(order.deliverAt ? T.movedOnly : T.movedNone);
    return {
      id: order.id,
      ...(order.demo ? { demo: true } : {}),
      createdAt: order.createdAt,
      deliverAt: order.deliverAt,
      lines: order.lines.map(({ needsStaff, ...l }) => ({ ...l, label: labels.lineLabel(l, lang), totalLabel: labels.priceLabel(l.total, lang) })),
      total: order.total,
      totalLabel: labels.priceLabel(order.total, lang),
      payment: order.payment,
      status: order.status,
      inProgress: ['confirmed', 'paid'].includes(order.status),
      statusLabel: order.payment === 'note' && ['confirmed', 'paid', 'delivered'].includes(order.status) ? PAY_WORDS[lang === 'en' ? 'en' : 'fr'].dueOnSite : labels.statusLabel(order, lang, { arrival: null }),
      collectAt: 'departure',
      ...(order.payment === 'note' ? { onSiteLabel: PAY_WORDS[lang === 'en' ? 'en' : 'fr'].dueOnSite } : {}),
      ...(order.payment === 'none' ? { freeLabel: PAY_WORDS[lang === 'en' ? 'en' : 'fr'].free } : {}),
      ...(chip ? { deliveryLabel: chip } : {}),
      fulfilment: 'delivery',
      promise: promised.promise,
      ...(promised.extraPromises.length ? { extraPromises: promised.extraPromises } : {}),
      ...(notices.length ? { notices } : {}),
      ...(order.status === 'awaiting_payment' && order.paymentUrl && order.heldUntil && Date.parse(order.heldUntil) > now().getTime() ? { paymentUrl: order.paymentUrl } : {}),
      ...(order.status === 'abandoned' ? { cartLines: order.lines.filter((l) => l.kind === 'option').map((l) => ({ kind: 'option', id: l.id, quantity: l.quantity })) } : {}),
    };
  }

  function list(req, res) {
    const lang = languageOf(req, null);
    // Demo mode rule 11 — the session's simulated orders, from memory.
    const mine = req.guest.demo ? demoOrders().list(req.guest.session.id) : orders().listForBooking(req.guest.booking.bookingId);
    return publicHttp.ok(res, { orders: mine.map((o) => orderView(o, lang, req.guest.booking)) });
  }

  const ownOrder = (req) => {
    if (req.guest.demo) return demoOrders().find(req.guest.session.id, req.params.id);
    const id = /^\d+$/.test(String(req.params.id)) ? Number(req.params.id) : NaN;
    const order = Number.isInteger(id) ? orders().findById(id) : null;
    return order && Number(order.resourceBookingId) === Number(req.guest.booking.bookingId) ? order : null;
  };
  const notFound = (res) => fail(res, refusal(404, 'ORDER_NOT_FOUND', 'orderNotFound'));
  const refreshedAt = new Map();

  async function read(req, res) {
    let order = ownOrder(req);
    if (!order) return notFound(res);
    if (req.guest.demo) return publicHttp.ok(res, orderView(order, languageOf(req, null), req.guest.booking));
    const at = now().getTime();
    if (order.status === 'awaiting_payment' && order.paymentLinkId && !(at - (refreshedAt.get(order.paymentLinkId) || -Infinity) < REFRESH_MS)) {
      refreshedAt.set(order.paymentLinkId, at);
      await payments().refreshBasketLink(order.paymentLinkId);
      order = orders().findById(order.id);
    }
    return publicHttp.ok(res, orderView(order, languageOf(req, null), req.guest.booking));
  }

  async function abandon(req, res) {
    const order = ownOrder(req);
    if (!order) return notFound(res);
    // Demo mode rule 11 — giving a simulated order up removes it, its lines back in the cart like an abandoned one.
    if (req.guest.demo) {
      demoOrders().remove(req.guest.session.id, order.id);
      return publicHttp.ok(res, orderView({ ...order, status: 'abandoned' }, languageOf(req, null), req.guest.booking));
    }
    if (order.status !== 'awaiting_payment') return fail(res, refusal(409, 'ORDER_NOT_PENDING', 'orderNotPending'));
    const moved = orders().markAbandoned(order.id, now());
    if (moved && order.paymentLinkId) {
      try { await payments().withdrawBasketLink(order.paymentLinkId); } catch { /* the link lapses within 30 minutes anyway */ }
    }
    return publicHttp.ok(res, orderView(orders().findById(order.id), languageOf(req, null), req.guest.booking));
  }

  /** The longest preparation lead of the staff-prepared options of an order. */
  const leadOf = (order) => {
    const leads = order.lines.filter((l) => l.kind === 'option' && l.needsStaff).map((l) => {
      const found = items().get('option', l.id);
      return found ? Number(found.item.leadMinutes) || 0 : 0;
    });
    return leads.length ? Math.max(...leads) : 0;
  };

  /**
   * The order's side of its paid card link (`ctx.paymentBasket`): its lines join the booking under « En fin de séance », already paid, when they still can; else `paid_conflict`
   * and the money opens a refund obligation. An extension is judged again: the next hour may have been taken meanwhile.
   */
  function paid({ order, amountCents, paidDate, paidAt, providerPaymentId, linkId }) {
    const { notHonoured, partlyOwed } = sdk.coreModule('basketRefundOutcome');
    if (order.paymentLinkId != null && linkId != null && Number(order.paymentLinkId) !== Number(linkId)) return notHonoured('commande introuvable');
    if (['paid', 'delivered', 'paid_conflict', 'confirmed'].includes(order.status)) return { effect: 'guest-order-already-settled' };
    const at = now();
    const paidCents = Math.round(Number(amountCents) || 0);
    let outcome = null;
    let late = false;
    db().transaction(() => {
      db().prepare('UPDATE guest_orders SET heldUntil = NULL WHERE id = ?').run(order.id);
      const conflict = (reason) => { orders().markPaidConflict(order.id, { now: at, paidAt }); outcome = notHonoured(reason); };
      if (order.status === 'abandoned') return conflict('commande abandonnée avant le paiement, commande non honorée');
      if (order.status === 'cancelled') return conflict('commande annulée avant le paiement, commande non honorée');
      const written = commit(order, { paid: { amountCents: paidCents, paidAt: paidDate || (paidAt || '').slice(0, 10), source: `payment-link:${linkId}`, paymentLinkId: linkId } });
      if (!written.ok) {
        late = order.lines.some((l) => l.kind === EXTENSION_KIND) && ['TOO_LATE', 'ENDED'].includes(written.code);
        return conflict(late ? 'prolongation payée après l’heure limite, commande non honorée' : 'séance ou article plus disponible, commande non honorée');
      }
      const delivery = deliveryAfterPayment({
        deliverAt: order.deliverAt, leadMinutes: leadOf(order), at, stay: pseudoStayOf(offer().sessionOf(order.resourceBookingId)), schedule: scheduleOf(at),
      });
      orders().markPaid(order.id, { now: at, paidAt, deliverAt: delivery.deliverAt, deliverMoved: delivery.moved ? 1 : 0 });
      outcome = { effect: 'guest-order-paid' };
      return null;
    })();
    const booking = offer().sessionOf(order.resourceBookingId);
    const after = orders().findById(order.id);
    if (booking) notifyStaff(after, booking, { conflict: after.status === 'paid_conflict', ...(late ? { reason: 'prolongation payée après l’heure limite : à rembourser' } : {}) });
    return outcome;
  }

  // ---------------------------------------------------------------- « Prolonger d'une heure » (rule 19)
  const extendRefusal = (code) => {
    const keys = {
      NEXT_HOUR_TAKEN: ['nextHourTaken', 409], EXTENSION_STALE: ['extensionStale', 409], CLOSED: ['closedHour', 409], TOO_LATE: ['tooLate', 409], ENDED: ['sessionEnded', 409],
    };
    const [key, status] = keys[code] || ['extendFailed', 409];
    return refusal(status, code in keys ? code : 'EXTEND_FAILED', key);
  };

  function extendQuote(req, res) {
    const lang = languageOf(req, null);
    const quoted = quoteExtension(req.guest);
    if (!quoted.ok) return fail(res, extendRefusal(quoted.code));
    return publicHttp.ok(res, {
      lines: [{ kind: EXTENSION_KIND, title: (EXTEND_WORDS[lang] || EXTEND_WORDS.fr).action, quantity: 1, total: quoted.totalCents / 100, totalLabel: labels.priceLabel(quoted.totalCents / 100, lang) }],
      total: quoted.totalCents / 100,
      totalLabel: labels.priceLabel(quoted.totalCents / 100, lang),
      endTime: quoted.endTime,
      untilLabel: clock(quoted.endTime, lang),
      canPayCard: extendCardOn(req.guest),
      noteLabel: (PAY_WORDS[lang] || PAY_WORDS.fr).onSite,
    });
  }

  const extend = guarded(async (req, res) => {
    const body = req.body;
    if (!isObject(body) || Object.keys(body).some((k) => !['payment', 'endTime'].includes(k)) || !['card', 'note'].includes(body.payment)) return fail(res, invalid('invalidPayment'));
    const rawKey = req.get('Idempotency-Key');
    if (rawKey !== undefined && !CLIENT_KEY.test(rawKey)) return fail(res, invalid('invalidRequest'));
    const { guest } = req;
    const lang = languageOf(req, null);
    if (guest.demo && rawKey) {
      const simulated = demoOrders().findByClientKey(guest.session.id, rawKey);
      if (simulated) return publicHttp.ok(res, { orderId: simulated.id, status: 'confirmed', demo: true });
    }
    const earlier = rawKey && !guest.demo ? orders().findByClientKey(guest.session.id, rawKey) : null;
    if (earlier) return replay(res, earlier);
    const quoted = quoteExtension(guest);
    if (!quoted.ok) return fail(res, extendRefusal(quoted.code));
    // Rule 19 — the ask carries the end the guest was shown: the session moved since (a second phone, the desk) → refused, the sheet asks again. A body without it (an old cached bundle) is refused alike.
    if (body.endTime !== quoted.endTime) return fail(res, extendRefusal('EXTENSION_STALE'));
    if (body.payment === 'card' && quoted.totalCents > 0 && !extendCardOn(guest)) return fail(res, refusal(409, 'CARD_UNAVAILABLE', 'cardToOnSite'));
    const total = quoted.totalCents / 100;
    const title = (EXTEND_WORDS[lang] || EXTEND_WORDS.fr).action;
    const line = {
      kind: EXTENSION_KIND, id: 0, title, quantity: 1, unitPrice: total, total, totalLabel: labels.priceLabel(total, lang), fromEnd: guest.booking.end, endTime: quoted.endTime,
    };
    // Demo mode rule 30 — offered and refused by the real rules above; confirmed, it writes nothing and the demo session remembers its new end.
    if (guest.demo) {
      return simulate(res, guest, {
        lines: [line], total, deliverAt: null, payment: total <= 0 ? 'none' : body.payment, clientKey: rawKey || null,
      }, () => demoCommands().extend(guest.session.id, `${guest.lodging.resourceId}:${guest.session.demoMoment}`));
    }
    return settle(req, res, {
      guest, lines: [line], total, deliverAt: null, payment: total <= 0 ? 'none' : body.payment, clientKey: rawKey || null, lang, extension: true,
    });
  });

  return {
    abandon: guarded(abandon), create, extend, extendQuote, gateRead, lodging, me, open, paid, quote, read: guarded(read), list, sessionRead, shopRead, deliverySlots, factsOf, shownKeysOf, shownFor, notifyStaff, sessionLinkUrl,
  };
}

module.exports = {
  buildBathSessionController, stateOf, countdownLabel, STATE_LABELS,
};
