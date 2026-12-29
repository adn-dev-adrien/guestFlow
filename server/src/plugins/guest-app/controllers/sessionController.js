/**
 * The guest's way in and what a session reads (specs/guest-app/guest-app.md rules 1-11quater): the stay link, the
 * lodging poster (visitor mode only), the fallback lookup, `/me` and `/lodging`. The stay link proves the
 * stay: no name is ever asked of a guest who holds it (rules 2, 33).
 */

const QRCode = require('qrcode');
const sdk = require('../../sdk');
const registry = require('../../sdk/registry');
const {
  lookupAllowed, openingToday, resolveLink, resolveLookup,
} = require('../currentStay');
const { nameMatches } = require('../nameMatch');
const { shownModules, tileEntries } = require('../modules');
const { newUntil, tileOpenings } = require('../tileOpenings');
const { chooseHighlight, lockedMessage, statusLine, welcomeLine } = require('../homeHighlight');
const { pickSuggestion } = require('../soliomapFeed');
const gate = require('../gate');
const { noticesOf, noteBalanceOf } = require('../notices');
const { DEFAULT_MOMENT, isMoment } = require('../demoStay');
const { isNight } = require('../sun');
const { stayLodgingName } = require('../stayNaming');
const partyWords = require('../partyWords');
const { variantPaths } = require('../models/mediaModel');

const { languageOf } = require('../language');
const { COOKIE } = require('../middleware/guestSession');
const { fail, refusal } = require('../refusals');

const publicHttp = sdk.coreModule('publicHttp');
const { computeWindow, toParisIso } = sdk.coreModule('stayWindow');

const VISITOR_SESSION_MS = 24 * 60 * 60 * 1000;
const MAX_FIELD = 120;

const isText = (v) => typeof v === 'string' && v.trim() !== '' && v.length <= MAX_FIELD;

// Composed-stay-guest-lifecycle rule 2 — a composed stay is named as the stay (« Le domaine »); its house is still the lodging's.
const lodgingView = (lodging, stay = null, lang = 'fr') => ({ id: lodging.propertyId, name: stayLodgingName(stay, lodging.name, lang), slug: lodging.slug });

/**
 * Rule 18 `wifi` — the join text a phone reads from the QR. The WIFI: scheme escapes the backslash, `;`, `,`, `:` and
 * `"` with a backslash (audit R36-INJ-L1: the backslash itself was left bare, and a phone joined with a wrong password).
 */
function wifiPayload(wifi) {
  const escape = (text) => String(text ?? '').replace(/([\\;,:"])/g, '\\$1');
  const type = wifi.password ? 'WPA' : 'nopass';
  return `WIFI:T:${type};S:${escape(wifi.network)};P:${escape(wifi.password)};;`;
}

// Drawn at 600 px with a one-module margin: it is shown full screen to another phone's camera (rule 18).
async function wifiView(wifi) {
  const joinQr = await QRCode.toDataURL(wifiPayload(wifi), { width: 600, margin: 1, errorCorrectionLevel: 'M' });
  return { network: wifi.network, password: wifi.password, ...(wifi.note ? { note: wifi.note } : {}), joinQr };
}


function buildSessionController({
  lodgings, sessions, stays, stayLinks, orders, guestSession, soliomapUrl, soliomapFeed, now, readGateUrl = gate.keyUrlOf, readGateStart = gate.keyStartOf,
  demoLinks = () => ({ findLiveByToken: () => null }),
  appName = () => null, soliomapEmbed = () => false, bathCards = () => [], arrivalCard = () => null, arrivalSignalOf = () => null, estateCard = () => null, babyBedOf = () => null, bedsCardOf = () => null, homeReady = () => false, evReady = () => false, evCardOf = () => null, destinationSet = () => false, publishedPlaces = () => 0, onlineEstateCards = () => 0,
  pending = () => null, shareUrl = () => null, visitKeys = () => [], visitMe = () => null, demoBlock = () => ({}), bathSpaces = () => ({ findEnabled: () => null }),
}) {
  function factsOf(lodging) {
    return {
      ...lodgings().soldCounts(lodging.propertyId),
      gateAccess: registry.isLive('gate-access'),
      wifiConfigured: lodging.wifi.available && lodging.wifi.network !== '',
      soliomapUrl: soliomapUrl(),
      contactCount: lodging.contacts.length,
      destination: destinationSet(),
      homeReady: homeReady(lodging.propertyId),
      evReady: evReady(),
      publishedPlaces: publishedPlaces(),
      onlineEstateCards: onlineEstateCards(),
    };
  }

  /**
   * specs/guest-app/guest-app-feedback-4-14.md rule 9a — the instants the session's tiles open at, `{ now, at: { gate, home } }`, or null for a
   * visitor. The gate key's start is the house's; Domotique waits for a same-day departure of the lodging (a demo has no neighbour).
   */
  function openingsOf(guest, at) {
    if (!guest || !guest.stay || !guest.window) return null;
    const { stay, window } = guest;
    const departing = guest.demo || typeof stays().departingOn !== 'function' ? [] : stays().departingOn(stay.propertyId, stay.startDate, stay.id);
    return {
      now: at,
      at: tileOpenings({
        stay,
        window,
        gateKeyStartsAt: guest.demo ? null : readGateStart(stay.id),
        departingWindowEnds: departing.map((row) => computeWindow(row)).filter(Boolean).map((w) => w.end),
      }),
    };
  }

  const shownFor = (lodging, mode, lang, guest = null) => shownModules(lodging.modules, factsOf(lodging), mode, lang, openingsOf(guest, now()));

  /** Rules 6-9 — the tiles of the session: open ones as before, locked ones with the toast's words, timed ones with their instant and their « new » mark. */
  function tilesFor(guest, lang, at) {
    const { lodging, mode } = guest;
    return tileEntries(lodging.modules, factsOf(lodging), mode, lang, openingsOf(guest, at)).map(({ opensAt, locked, ...tile }) => {
      if (!opensAt) return tile;
      if (locked) return { ...tile, locked: true, opensAt: opensAt.toISOString(), lockedMessage: lockedMessage(opensAt, at, lang) };
      const until = newUntil(opensAt, at);
      return { ...tile, opensAt: opensAt.toISOString(), ...(until ? { newUntil: until.toISOString() } : {}) };
    });
  }

  const unknownCode = (res) => fail(res, refusal(404, 'CODE_NOT_FOUND', 'unknownCode'));

  function answer(res, {
    mode, lodging, opensAt, ended, stay = null, lang = 'fr',
  }) {
    return publicHttp.ok(res, {
      // A « Mon bain » space (a demo session shown on one) answers like the link of an outside booking.
      ...(lodging.kind === 'bath' ? { kind: 'session' } : {}),
      mode,
      lodging: lodgingView(lodging, stay, lang),
      ...(opensAt ? { opensAt: opensAt.toISOString() } : {}),
      ...(ended ? { ended: true } : {}),
    });
  }

  /** Rule 4 — the same device, the same stay, the same phase: its session goes on. */
  function reusable(req, { propertyId, reservationId, mode }) {
    const current = guestSession.load(req);
    if (!current || current.demo || current.session.propertyId !== propertyId) return null;
    return current.session.reservationId === reservationId && current.mode === mode ? current : null;
  }

  function open(req, res, {
    lodging, reservationId = null, mode, origin, stayLinkId = null, expiresAt, opensAt = null, ended = false, stay = null,
  }) {
    const at = now();
    const named = { stay, lang: languageOf(req, stay) };
    const again = reusable(req, { propertyId: lodging.propertyId, reservationId, mode });
    if (again) {
      guestSession.setCookie(res, again.token, new Date(again.session.expiresAt));
      return answer(res, {
        mode, lodging, opensAt, ended, ...named,
      });
    }
    const { token, session } = sessions().create({
      propertyId: lodging.propertyId, reservationId, mode, origin, stayLinkId, expiresAt, now: at,
    });
    guestSession.setCookie(res, token, new Date(session.expiresAt));
    return answer(res, {
      mode, lodging, opensAt, ended, ...named,
    });
  }

  const visitorExpiry = (at) => new Date(at.getTime() + VISITOR_SESSION_MS);

  // Rules 1, 2, 4 — the stay link. A guessed, stale or revoked token, a cancelled stay and a lodging off all
  // read like an unknown code (no oracle).
  function openFromLink(req, res, stayToken) {
    const link = isText(stayToken) ? stayLinks().findLiveByToken(stayToken) : null;
    const stay = link && stays().byId(link.reservationId);
    const lodging = stay && lodgings().findEnabled(stay.propertyId);
    const at = now();
    const resolved = lodging ? resolveLink(stay, at) : null;
    if (!resolved) return unknownCode(res);
    const common = { lodging, origin: 'link', stayLinkId: link.id };
    if (resolved.mode === 'stay') {
      return open(req, res, {
        ...common, reservationId: stay.id, stay, mode: 'stay', expiresAt: resolved.window.end,
      });
    }
    if (resolved.mode === 'preArrival') {
      return open(req, res, {
        ...common, reservationId: stay.id, stay, mode: 'preArrival', expiresAt: resolved.window.start, opensAt: resolved.window.start,
      });
    }
    return open(req, res, {
      ...common, mode: 'visitor', expiresAt: visitorExpiry(at), ended: true,
    });
  }

  // Rule 3 — the lodging poster opens its visitor mode, never a stay, at any time.
  function openFromPoster(req, res, lodgingCode) {
    const lodging = isText(lodgingCode) ? lodgings().findEnabledByCode(lodgingCode) : null;
    if (!lodging) return unknownCode(res);
    return open(req, res, {
      lodging, mode: 'visitor', origin: 'poster', expiresAt: visitorExpiry(now()),
    });
  }

  // POST /sessions — `{ stayToken }` or `{ lodgingCode }` (§4.3); the stay link wins when both are sent.
  function createSession(req, res) {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.stayToken !== undefined) return openFromLink(req, res, body.stayToken);
    return openFromPoster(req, res, body.lodgingCode);
  }

  /**
   * Demo mode rules 1, 3, 4, 6 — the demo link opens a demo session on the first lodging the app shows, at the stay moment. The same device on
   * the same link keeps its session (its lodging, its moment, its simulated orders). An unknown or revoked link reads like an unknown code.
   */
  function createDemoSession(req, res) {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const link = isText(body.demoToken) ? demoLinks().findLiveByToken(body.demoToken) : null;
    if (!link) return unknownCode(res);
    const [first] = lodgings().listEnabled();
    if (!first) return fail(res, refusal(404, 'NO_LODGING', 'noLodging'));
    const current = guestSession.load(req);
    if (current && current.demo && Number(current.session.demoLinkId) === Number(link.id)) {
      guestSession.setCookie(res, current.token, new Date(current.session.expiresAt));
      return answer(res, {
        mode: current.mode, lodging: current.lodging, opensAt: current.mode === 'before' ? current.window.start : null, ended: Boolean(current.ended) || current.mode === 'ended',
      });
    }
    const at = now();
    const { token, session } = sessions().create({
      propertyId: first.propertyId, mode: 'visitor', origin: 'demo', demoLinkId: link.id, demoMoment: DEFAULT_MOMENT, expiresAt: visitorExpiry(at), now: at,
    });
    const opened = guestSession.load({ headers: { cookie: `${COOKIE}=${token}` } });
    // A stay the window helpers cannot build (an unreadable check-in time) opens nothing: the session is taken back, never a 500.
    if (!opened) {
      sessions().remove(session.id);
      return fail(res, refusal(404, 'NO_LODGING', 'noLodging'));
    }
    guestSession.setCookie(res, token, new Date(session.expiresAt));
    return answer(res, { mode: opened.mode, lodging: opened.lodging, ended: Boolean(opened.ended) });
  }

  // POST /sessions/lookup — rules 6, 7, 11quater, 54. Every failure is the one generic 404, and the name is
  // compared even when no stay carries that number. Two stays sharing a number are each tried against the name. A
  // number the core made opens nothing (D28): it answers like an unknown stay.
  function lookup(req, res) {
    const { lastName, reservationNumber } = req.body || {};
    const candidates = isText(lastName) && isText(reservationNumber)
      ? stays().byReservationNumber(reservationNumber.trim())
      : [];
    const at = now();
    const found = (candidates.length ? candidates : [null]).map((stay) => {
      const nameOk = nameMatches(lastName, [stay ? stay.clientLastName : '']);
      const lodging = stay && lodgings().findEnabled(stay.propertyId);
      const resolved = stay && nameOk && lodging && lookupAllowed(stay) ? resolveLookup(stay, at) : null;
      return resolved ? { stay, lodging, resolved } : null;
    }).find(Boolean);
    if (!found) return fail(res, refusal(404, 'STAY_NOT_FOUND', 'stayNotFound'));
    return open(req, res, {
      lodging: found.lodging, reservationId: found.stay.id, stay: found.stay, mode: found.resolved.mode, origin: 'lookup', expiresAt: found.resolved.window.end,
    });
  }

  /** Rule 15bis — one dated Soliomap event for a stay or pre-arrival session, while the lodging shows Soliomap. */
  async function suggestionFor({ mode, stay, shown, at, lang }) {
    if (!shown.some((m) => m.key === 'soliomap')) return null;
    const activities = await soliomapFeed.activities();
    return pickSuggestion(activities, { mode, stay, now: at, lang, soliomapUrl: soliomapUrl() });
  }

  /** Rule 13 — the gate tile says whether the key is ready; its URL only reaches a stay session. */
  function withGate(tiles, guest, lang) {
    if (!tiles.some((t) => t.key === 'gate' && !t.locked)) return tiles;
    const state = gate.gateState({ mode: guest.mode, reservationId: guest.stay && guest.stay.id, demo: Boolean(guest.demo) }, readGateUrl);
    return tiles.map((t) => (t.key !== 'gate' || t.locked ? t : {
      ...t,
      state: state.state,
      ...(state.url ? { url: state.url } : {}),
      ...(state.code ? { code: state.code } : {}),
      ...(gate.stateLabel(state.state, lang) ? { stateLabel: gate.stateLabel(state.state, lang) } : {}),
    }));
  }

  // GET /me — rule 8: this payload is the whole of what a session learns about its stay.
  async function me(req, res) {
    const { stay, window, lodging, mode } = req.guest;
    const lang = languageOf(req, stay);
    const at = now();
    const shown = shownFor(lodging, mode, lang, req.guest);
    const tiles = withGate(tilesFor(req.guest, lang, at), req.guest, lang);
    // §6.1 — the night register from sunset to sunrise at the estate, the same moment on every device.
    const base = {
      mode, appName: String(appName() || '').trim(), lodging: lodgingView(lodging, req.guest.demo ? null : stay, lang), language: lang, isNight: isNight(at), tiles,
    };
    // Demo mode rule 8 — only a demo session says so, and which lodgings and moments it can switch to.
    const demo = req.guest.demo ? { ...demoBlock(req.guest), ...(req.guest.ended ? { ended: true } : {}) } : {};
    // Rule 3 — a visitor learns nothing of any stay, not even that one starts today.
    if (!stay) return publicHttp.ok(res, { ...base, ...demo, welcome: welcomeLine(lodging.name, lang) });
    const opening = mode === 'preArrival' ? openingToday(stay, window, at) : null;
    // specs/guest-app/guest-app-bath-home-scheduling.md rules 4-6 — the bath cards, where the shop that books the bath is shown: the home's one
    // word on the bath.
    const bath = shown.some((m) => m.key === 'bath') && shown.some((m) => m.key === 'shop') ? bathCards(req.guest, at, lang) : [];
    const highlight = mode === 'stay' ? chooseHighlight({
      stay,
      now: at,
      shown: shown.map((m) => m.key),
      orderReady: req.guest.demo ? false : orders().deliveredRecently(stay.id, at),
      lang,
    }) : null;
    const arrival = arrivalCard(req.guest, at, lang);
    const signal = arrivalSignalOf(req.guest, at, lang);
    // specs/sas/arrival-sas-rework.md rule 13 — what the guest still owes the desk; a demo stay owes nothing, a visitor never gets here.
    const owed = !req.guest.demo && stay.kind === 'reservation' ? pending(stay.id) : null;
    // « Ma note » and its card payment belong to the orders module: without it, a notice has no payment and the quiet line leads nowhere.
    const hasNote = shown.some((m) => m.key === 'orders');
    const notices = noticesOf(owed, lang, { canPay: hasNote });
    const noteBalance = hasNote ? noteBalanceOf(owed, lang) : null;
    const toEstate = estateCard(req.guest, at, lang);
    const babyBed = babyBedOf(req.guest, lang);
    // specs/guest-app/guest-app-party-and-beds.md rule 27 — a closed plan leaves the home: nothing left to do there.
    const beds = bedsCardOf(req.guest, lang);
    const bedsCard = beds && !['closed', 'closedDone'].includes(beds.state) ? beds : null;
    const evCharge = shown.some((m) => m.key === 'evCharging') ? evCardOf(stay, lang) : null;
    const suggestion = await suggestionFor({ mode, stay, shown, at, lang });
    return publicHttp.ok(res, {
      ...base,
      ...demo,
      guest: { firstName: stay.clientFirstName || '' },
      stay: {
        arrival: toParisIso(window.checkIn),
        departure: toParisIso(window.checkOut),
        partySize: ['adults', 'teens', 'children', 'babies'].reduce((sum, key) => sum + Number(stay[key] || 0), 0),
        // specs/guest-app/guest-app-party-and-beds.md rule 1 — the party line, said by the server; it opens « Voyageurs ».
        partyLabel: partyWords.partyLabel(stay, lang),
        statusLine: statusLine(stay, window, at, lang),
        // specs/sas/arrival-sas-rework.md rule 16 — the stay's own link, which the header's share icon passes on.
        ...(!req.guest.demo && stay.kind === 'reservation' && shareUrl(stay.id) ? { shareUrl: shareUrl(stay.id) } : {}),
      },
      ...(opening ? { opensAt: opening.opensAt.toISOString() } : {}),
      ...(suggestion ? { suggestion } : {}),
      ...(highlight ? { highlight } : {}),
      ...(bath.length ? { bath } : {}),
      ...(notices.length ? { notices } : {}),
      ...(noteBalance ? { noteBalance } : {}),
      ...(arrival ? { arrivalTime: arrival } : {}),
      ...(signal ? { arrivalSignal: signal } : {}),
      ...(toEstate ? { comeToEstate: toEstate } : {}),
      ...(babyBed ? { babyBedOffer: babyBed } : {}),
      ...(bedsCard ? { bedsCard } : {}),
      ...(evCharge ? { evCharge } : {}),
    });
  }

  // GET /lodging — a session, or the printed code in visitor mode (rule 5). Only what the lodging shows.
  async function lodging(req, res) {
    const guest = guestSession.load(req);
    const code = req.query && req.query.lodgingCode;
    const shownLodging = guest ? guest.lodging : (isText(code) && lodgings().findEnabledByCode(code));
    if (!shownLodging) return fail(res, refusal(401, 'SESSION_EXPIRED', 'sessionExpired'));
    const lang = languageOf(req, guest && guest.stay);
    const shown = shownFor(shownLodging, guest ? guest.mode : 'visitor', lang, guest);
    const has = (key) => shown.some((m) => m.key === key);
    const heroPath = lodgings().mediaPath(shownLodging.heroMediaId);
    return publicHttp.ok(res, {
      name: stayLodgingName(guest && !guest.demo ? guest.stay : null, shownLodging.name, lang),
      heroUrl: heroPath ? `/uploads/${heroPath}` : null,
      // The hero is read at the size of the screen, like every booklet cover (the original upload is the 1600 px copy).
      ...(heroPath ? { heroSizes: Object.fromEntries(Object.entries(variantPaths(heroPath)).map(([width, path]) => [width, `/uploads/${path}`])) } : {}),
      modules: shown,
      ...(has('wifi') ? { wifi: await wifiView(shownLodging.wifi) } : {}),
      // The « appelez-nous » sheets (arrival hour, bath move) read the list whatever the tile's switch says (establishment rule 22).
      contacts: has('contacts') || (guest && ['stay', 'preArrival'].includes(guest.mode)) ? shownLodging.contacts : [],
      // Rule 15 — the « Activités » tile opens Soliomap in the app's frame only once the studio switch says it may.
      ...(has('soliomap') ? { soliomap: { url: soliomapUrl(), embed: soliomapEmbed() } } : {}),
    });
  }

  /**
   * GET /gate — rules 12-14: `{ state, url? }`. `gate-access` off → its plugin is inactive; the lodging's gate module
   * off → `MODULE_OFF`; any session but a stay → `outside`, never a URL.
   */
  function gateRead(req, res) {
    if (!gate.gateLive()) return res.status(404).json({ error: 'PLUGIN_INACTIVE', plugin: gate.GATE_PLUGIN });
    const { lodging, mode, stay } = req.guest;
    if (!shownFor(lodging, 'stay').some((m) => m.key === 'gate')) return fail(res, refusal(404, 'MODULE_OFF', 'moduleOff'));
    return publicHttp.ok(res, gate.gateState({ mode, reservationId: stay && stay.id, demo: Boolean(req.guest.demo) }, readGateUrl));
  }

  /**
   * Demo mode rules 7, 27 — `POST /sessions/demo/switch { propertyId, moment }` or `{ resourceId, moment }`: the lodging or the « Mon bain » space and the moment a demo session shows, answered
   * like `/me` (the lodging's or the space's). Exactly one target; any other session is refused: it has nothing to switch.
   */
  async function switchDemo(req, res) {
    if (!req.guest.demo) return fail(res, refusal(403, 'NOT_A_DEMO', 'notADemo'));
    const { propertyId, resourceId, moment } = req.body && typeof req.body === 'object' ? req.body : {};
    const lodgingAsked = propertyId !== undefined && propertyId !== null;
    const spaceAsked = resourceId !== undefined && resourceId !== null;
    const lodging = lodgingAsked && !spaceAsked && Number.isInteger(propertyId) ? lodgings().findEnabled(propertyId) : null;
    const space = spaceAsked && !lodgingAsked && Number.isInteger(resourceId) ? bathSpaces().findEnabled(resourceId) : null;
    if ((!lodging && !space) || !isMoment(moment)) return fail(res, refusal(400, 'INVALID_INPUT', 'invalidDemoChoice'));
    sessions().switchDemo(req.guest.session.id, space ? { resourceId: space.resourceId, moment } : { propertyId: lodging.propertyId, moment });
    req.guest = guestSession.load(req);
    return req.guest.kind === 'session' ? visitMe(req, res) : me(req, res);
  }

  /** The keys a lodging shows a session of this mode. */
  const shownKeys = (shownLodging, mode, guest = null) => shownFor(shownLodging, mode, 'fr', guest).map((m) => m.key);

  /** The shown keys of the request's session, for `requireModule`. */
  const shownKeysOf = (req) => (req.guest.kind === 'session' ? visitKeys(req) : shownKeys(req.guest.lodging, req.guest.mode, req.guest));

  return {
    createDemoSession, createSession, factsOf, gateRead, lodging, lookup, me, shownKeys, shownKeysOf, switchDemo,
  };
}

module.exports = { buildSessionController, wifiPayload, wifiView };
