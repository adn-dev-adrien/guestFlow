/**
 * Application clients « Mon séjour » (specs/guest-app/guest-app.md). Owns `/public/v1/guest/**`, `/api/guest-app/**`, its
 * tables and its settings. Nothing in the core behaves differently while it is absent (rule 22); the money and
 * the reservation write stay core.
 */

const sdk = require('../sdk');
const registry = require('../sdk/registry');
const { MIGRATIONS, TABLES } = require('./migrations');
const settings = require('./settings');
const createLodgingsModel = require('./models/lodgingsModel');
const createSessionsModel = require('./models/sessionsModel');
const createStaysModel = require('./models/staysModel');
const createOrdersModel = require('./models/ordersModel');
const absenceImpact = require('./absenceImpact');
const { createClientPurchases } = require('./clientPurchases');
const comeToEstate = require('./comeToEstate');
const establishmentFacts = require('./establishmentFacts');
const createArrivalTimesModel = require('./models/arrivalTimesModel');
const createArrivalSignalsModel = require('./models/arrivalSignalsModel');
const createBedAssignmentsModel = require('./models/bedAssignmentsModel');
const createOverflowLinksModel = require('./models/overflowLinksModel');
const createItemsModel = require('./models/itemsModel');
const createStayLinesModel = require('./models/stayLinesModel');
const createStayLinksModel = require('./models/stayLinksModel');
const createDemoLinkModel = require('./models/demoLinkModel');
const createSessionLinksModel = require('./models/sessionLinksModel');
const createBathSpacesModel = require('./models/bathSpacesModel');
const createSubjectValuesModel = require('./models/subjectValuesModel');
const createServiceHoursModel = require('./models/serviceHoursModel');
const createBookletModel = require('./models/bookletModel');
const createMediaModel = require('./models/mediaModel');
const createStockModel = require('./models/stockModel');
const createHomeBlocksModel = require('./models/homeBlocksModel');
const createPlacesModel = require('./models/placesModel');
const createEstateCardsModel = require('./models/estateCardsModel');
const createNotePaymentsModel = require('./models/notePaymentsModel');
const createEvChargesModel = require('./models/evChargesModel');
const { alertPush } = require('./stock');
const mediaFiles = require('./media');
const { parisDate } = require('./currentStay');
const { createEvCharging, priceCentsOf, lockedSettingRefusal } = require('./evCharging');
const { createEvSessions, PUSH_CHANNEL: EV_PUSH_CHANNEL } = require('./evSessions');
const { EV_CHARGE_ACTIVE } = require('./evCharging');
const { buildEvChargingController } = require('./controllers/evChargingController');
const hosting = require('./appHosting');
const { createSoliomapFeed } = require('./soliomapFeed');
const { buildGuestSession } = require('./middleware/guestSession');
const { buildSessionController } = require('./controllers/sessionController');
const { buildBathSessionController } = require('./controllers/bathSessionController');
const { buildBathAdminController } = require('./controllers/bathAdminController');
const { readModules: readBathModules } = require('./bathModules');
const stayModules = require('./modules');
const { buildLodgingsController } = require('./controllers/lodgingsController');
const { buildStayLinksController } = require('./controllers/stayLinksController');
const { buildStayCodeController } = require('./controllers/stayCodeController');
const { buildItemsController } = require('./controllers/itemsController');
const { buildShopController } = require('./controllers/shopController');
const { buildOrdersController, ORDER_SOURCE, ORDER_REFUND_LABELS } = require('./controllers/ordersController');
const { buildArrivalTimeController, PUSH_CHANNEL } = require('./controllers/arrivalTimeController');
const { buildArrivalSignalController } = require('./controllers/arrivalSignalController');
const { buildBabyBedController } = require('./controllers/babyBedController');
const bedPlan = require('./bedPlan');
const { buildBedPlanController } = require('./controllers/bedPlanController');
const { buildOverflowBedsController } = require('./controllers/overflowBedsController');
const { buildPartyController } = require('./controllers/partyController');
const bedPlanWords = require('./bedPlanWords');
const arrivalSignalWords = require('./arrivalSignal');
const { buildOrdersAdminController, summarizeRecent } = require('./controllers/ordersAdminController');
const { buildArrivalOrdersController } = require('./controllers/arrivalOrdersController');
const { buildNoteController, NOTE_SOURCE, NOTE_REFUND_LABELS } = require('./controllers/noteController');
const { buildServiceHoursController } = require('./controllers/serviceHoursController');
const { buildBookletController, buildBookletResolver } = require('./controllers/bookletController');
const { buildStudioController } = require('./controllers/studioController');
const { buildStudioSettingsController } = require('./controllers/studioSettingsController');
const { buildHomeController } = require('./controllers/homeController');
const { buildPlacesController } = require('./controllers/placesController');
const { buildEstateCardsController } = require('./controllers/estateCardsController');
const { buildStudioSubjectsController } = require('./controllers/studioSubjectsController');
const { createStudioEngine } = require('./studio/engine');
const { createEstablishmentSubject } = require('./studio/establishmentSubject');
const { buildPublicRouter } = require('./routes/public');
const { buildAdminRouter } = require('./routes/admin');
const { createGuestLimiters } = require('./rateLimiters');
const gate = require('./gate');
const { createDemoOrders } = require('./demoOrders');
const { createDemoCommands } = require('./demoCommands');
const { buildDemoPricing } = require('./demoPricing');
const { buildDemoBlock } = require('./demoBlock');
const stayAppEmail = require('./emailContext');
const { stayLinkUrl } = require('./qrPoster');

const id = 'guest-app';
const DAY_MS = 24 * 60 * 60 * 1000;
// Rule 37ter — the arrival sweep: idempotent, so it runs often and a stay counts within minutes of its arrival day.
const STOCK_SWEEP_MS = 5 * 60 * 1000;
const STOCK_EVENTS = Object.freeze(['reservation.created', 'reservation.updated', 'reservation.cancelled', 'reservation.deleted']);

/** The plugin's settings for a suite: the declared defaults, then what the suite writes. */
function memorySettings(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    get: (key) => (values.has(key) ? values.get(key) : (settings.DECLARED.find((d) => d.key === key) || {}).default ?? null),
    set: (key, value) => { values.set(key, value); },
  };
}

const once = (build) => {
  let built = null;
  return () => {
    if (!built) built = build();
    return built;
  };
};

// The translation catalogue of the language served; tests hand one bound to their own database.
const coreTranslator = (lang) => sdk.coreModule('translationResolver').forLang(lang);

// The hourly slots come from the scheduler `hourly-resources` declares, never from that plugin's files.
const coreScheduler = () => sdk.core.resourceScheduler();

// The house's data comes from the Sowel connector's declaration, never from its tables (SDK 2.28.0).
const coreHomeData = () => sdk.core.homeData();

// The booklet photos sit under the instance's uploads, served by `/uploads` (specs/guest-app/guest-app.md §5).
const coreUploadsDir = () => sdk.coreModule('instancePaths').uploadsDir();

// Rule 58 — GuestFlow's own public address, which the guest host may never be.
const corePublicUrl = () => sdk.coreModule('settingsModel').publicUrl();

// Rules 34-35, 44 — the order is written, and paid, on the core's money path; the staff is told by push.
const corePayments = () => sdk.core.payments;
const corePush = () => sdk.coreModule('pushService');

// specs/sas/arrival-sas-rework.md rules 4, 7, 42-45 — what the stay still owes the desk, read through the core's one derivation, with what
// « Régler ma note » would bill (`payable.total`) and the purchases left to pay (`payable.note`).
function corePending(stayId) {
  const reservations = sdk.coreModule('reservationsModel');
  const row = reservations.getByIdWithDetails(Number(stayId));
  if (!row) return null;
  const payable = sdk.coreModule('stayNoteSettlement').payableOf(reservations, stayId);
  return {
    ...sdk.coreModule('pendingStayItems').pendingOf(row, { detailOf: (r) => reservations.arrivalComplementDetailOf(r) }),
    payable: { total: payable.total, note: payable.note },
  };
}

// specs/guest-app/guest-app-ev-charging.md rule 15 — the state of each custom line of the stay, read from the core's sale detail (the line itself, not its label):
// `due`, `paid` or `offered`, by `lineId` (the sale detail names a custom line `custom:<lineId>`); a line deleted from the fiche is absent. null when the detail cannot be read.
function coreLineStates(stayId) {
  const detail = sdk.coreModule('extraSale').saleDetailOf(Number(stayId));
  if (!detail) return null;
  const prefix = 'custom:';
  return new Map(detail.lines.filter((line) => String(line.ref).startsWith(prefix)).map((line) => [
    Number(String(line.ref).slice(prefix.length)), line.status === 'paid' || line.status === 'offered' ? line.status : 'due',
  ]));
}

// specs/guest-app/guest-app-bath-session-access.md — the outside bookings are read and written through the offer `hourly-resources` declares, never from its tables.
const coreBookingAccess = () => {
  const offer = sdk.core.resourceBookingOffer();
  return offer && typeof offer.sessionOf === 'function' ? offer : null;
};

function buildGuestApi({
  db, soliomapUrl, now = () => new Date(), limiters, translator = coreTranslator, scheduler = coreScheduler,
  appName = () => null, soliomapEmbed = () => false, guestHost = () => null, uploadsDir = coreUploadsDir, maxOrderTotal = () => 500,
  soliomapFeed = createSoliomapFeed({ url: soliomapUrl, now }),
  sale = () => sdk.coreModule('extraSale'), payments = corePayments, push = corePush,
  settingsStore = (() => { const store = memorySettings(); return () => store; })(), readGateUrl, readGateStart, httpsEnabled, publicUrl = () => '',
  homeData = coreHomeData, pending = corePending, bookingAccess = coreBookingAccess, suggestions = undefined,
  // specs/guest-app/guest-app-ev-charging.md rule 15 — the state of the stay's custom lines, by line id.
  lineStates = coreLineStates,
  // Rule 13 — the fiche's history entry of a cancelled stay that frees the socket.
  addHistory = (reservationId, entry) => sdk.coreModule('reservationsModel').addHistoryEntry(Number(reservationId), 'update', [entry]),
  // specs/guest-app/guest-app-studio-subject-interface.md rule 1 — the Studio's subjects whose owner is live; a suite hands the ones it declares.
  subjects = () => sdk.core.studioSubjects.list(),
  // specs/guest-app/guest-app-link-email.md rule 5 — the core's stay mail « Lien de l’application »; a suite hands a stand-in.
  sendStayAppLink = (args) => sdk.coreModule('guestAppLinkMail').sendStayAppLink(args),
  // specs/platforms/airbnb-scheduled-messages.md rule 1 — the stay a platform's confirmation code names, declared by a plugin; null while none is live.
  stayCodeResolver = () => sdk.core.stayCodeResolver(),
  log = () => {},
}) {
  const lodgings = once(() => createLodgingsModel(db()));
  const sessions = once(() => createSessionsModel(db()));
  const stays = once(() => createStaysModel(db()));
  const orders = once(() => createOrdersModel(db()));
  const arrivals = once(() => createArrivalTimesModel(db()));
  const arrivalSignals = once(() => createArrivalSignalsModel(db()));
  const bedAssignments = once(() => createBedAssignmentsModel(db()));
  const overflowLinks = once(() => createOverflowLinksModel(db()));
  const items = once(() => createItemsModel(db()));
  const stayLines = once(() => createStayLinesModel(db()));
  const stayLinks = once(() => createStayLinksModel(db()));
  const demoLinks = once(() => createDemoLinkModel(db()));
  const sessionLinks = once(() => createSessionLinksModel(db()));
  const bathSpaces = once(() => createBathSpacesModel(db()));
  // specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 8 — the destination typed in Réglages › Établissement, or null while its name or position is missing.
  const destinationNow = () => comeToEstate.destinationOf(establishmentFacts.destinationOf(db()));
  const subjectValues = once(() => createSubjectValuesModel(db()));
  // Demo mode rules 10, 11, 13 — what a demo session « does » lives in memory only, and is dropped with its session.
  const demoOrders = once(() => createDemoOrders());
  const demoCommands = once(() => createDemoCommands({ now }));
  const forgetDemoSessions = (ids) => { demoOrders().dropMany(ids); demoCommands().dropMany(ids); };
  const serviceHours = once(() => createServiceHoursModel(db()));
  const booklet = once(() => createBookletModel(db()));
  const media = once(() => createMediaModel(db()));
  const stock = once(() => createStockModel(db()));
  const homeBlocks = once(() => createHomeBlocksModel(db()));
  const placesModel = once(() => createPlacesModel(db()));
  const estateCards = once(() => createEstateCardsModel(db()));
  const onlineEstateCards = () => estateCards().countPublished();
  const notePayments = once(() => createNotePaymentsModel(db()));
  const evCharges = once(() => createEvChargesModel(db()));
  const fulfilment = () => settings.fulfilmentOf((key) => settingsStore().get(key));

  /** Rule 37quater — the low / out pushes a move of the stock made due, each once until the next restock. Best effort. */
  function alertStock(keys) {
    if (!keys || !keys.length) return;
    stock().alertsDue(keys, now()).forEach((alert) => {
      const [kind, itemId] = alert.key.split(':');
      const found = items().get(kind, itemId);
      const payload = { ...alertPush(alert, found ? found.core.title : ''), url: '/commandes-app' };
      Promise.resolve().then(() => push().sendToPref('guest-orders', payload)).catch(() => {});
    });
  }

  /** Rule 37ter — a reservation's counts brought to date, then the pushes it made due. */
  function reconcileStock(reservationId) {
    alertStock(stock().reconcile(reservationId, parisDate(now())));
    tellShortPreOrders();
  }

  /** Rule 37ter — the arrival day: every stay in progress, and every stay that took something and no longer should. */
  function sweepStock() {
    const today = parisDate(now());
    const ids = new Set([...stock().staysInProgress(today), ...stock().countedReservations()]);
    alertStock([...new Set([...ids].flatMap((reservationId) => stock().reconcile(reservationId, today)))]);
    tellShortPreOrders();
  }

  /** Rule 3e of stay-app-from-booking — a pre-order that took its stock at J-7 beyond what is left: one push per order. Best effort. */
  function tellShortPreOrders() {
    stock().convertPreOrders(now()).forEach((order) => {
      const articles = order.short.map(({ key, units }) => {
        const [kind, itemId] = key.split(':');
        const found = items().get(kind, itemId);
        return `${found ? found.core.title : ''} ×${units}`;
      }).join(', ');
      const day = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short' }).format(new Date(`${order.startDate}T12:00:00Z`));
      const payload = { title: 'Précommande sans stock', body: `Précommande sans stock : ${articles} — séjour ${order.reservationId}, arrivée le ${day}`, url: '/commandes-app' };
      Promise.resolve().then(() => push().sendToPref('guest-orders', payload)).catch(() => {});
    });
  }
  /**
   * Rule 72 — a stay cancelled, superseded or deleted cancels its orders (`cancelled`, stock and holds released). → the orders moved.
   * Rule 110 (owner, 2026-11-16, loop t1 B-2) — a card order paid before the cancellation is a collected line of the stay: its money is given back
   * from the cancellation's refund dialog only (`reservation-refunds.md` D3, D15), so the cancellation opens no register row for it.
   */
  function cancelOrdersOf(reservationId) {
    const stay = stays().byId(reservationId);
    if (stay && stay.kind === 'reservation') return [];
    const moved = orders().cancelForStay(reservationId, { now: now() });
    reconcileStock(reservationId);
    return moved;
  }

  /** Rule 21 — the orders of a session whose booking was deleted or marked no-show are cancelled, so the staff never prepare for a session that is gone. */
  function cancelOrdersOfGoneSessions() {
    const offer = bookingAccess();
    if (!offer) return [];
    return orders().bookingsWithStandingOrders().filter((id) => !offer.sessionOf(id)).flatMap((id) => orders().cancelForBooking(id, { now: now() }));
  }

  const collectionOf = (reservationId, at) => sale().collectionOf(reservationId, at);

  // specs/guest-app/guest-app-ev-charging.md — the garage socket billed to a stay. Set up = a socket and a valid price, both in Studio › Établissement.
  const evConfig = () => {
    const chargerId = String(settingsStore().get('evChargerId') || '').trim();
    const priceCents = priceCentsOf(settingsStore().get('evPricePerKwh'));
    return chargerId && priceCents !== null ? { chargerId, priceCents } : null;
  };
  const evResidents = () => {
    const at = now();
    const today = parisDate(at);
    const { computeWindow } = sdk.coreModule('stayWindow');
    return stays().inResidence(today).flatMap((stay) => {
      const lodging = lodgings().findEnabled(stay.propertyId);
      if (!lodging || !stayModules.readModules(lodging.modules).find((m) => m.key === 'evCharging').on) return [];
      const window = computeWindow(stay);
      if (!stay.arrivalSasDoneAt && !(window && window.checkIn <= at)) return [];
      return [{ reservationId: stay.id, guestName: [stay.clientFirstName, stay.clientLastName].filter(Boolean).join(' '), lodgingName: lodging.name }];
    });
  };
  const evStayLabel = (reservationId) => {
    const stay = stays().byId(reservationId);
    const lodging = stay && lodgings().get(stay.propertyId);
    return {
      guestName: stay ? [stay.clientFirstName, stay.clientLastName].filter(Boolean).join(' ') : '',
      lodgingName: lodging ? lodging.name : '',
    };
  };
  const evSellLine = ({
    reservationId, chargeId, label, amountCents, history, now: at,
  }) => {
    const sold = sale().sell(reservationId, [{
      articleRef: 'custom', label, amount: amountCents / 100, quantity: 1, fulfilmentRef: `ev-charge:${chargeId}`,
    }], { source: 'shop', now: at, history });
    if (sold.status === 200) return { ok: true };
    return { ok: false, status: 409, code: (sold.body && sold.body.code) || 'EV_LINE_REFUSED', message: (sold.body && sold.body.error) || 'La note du séjour ne peut plus recevoir cette recharge.' };
  };
  const evCharging = once(() => createEvCharging({
    charges: evCharges(), homeData, config: evConfig, residents: evResidents, stayLabel: evStayLabel, sellLine: evSellLine, now, lineStates, addHistory,
  }));
  const evSessions = once(() => createEvSessions({
    charges: evCharges(), socket: () => evCharging().socket(), stayLabel: evStayLabel, push: (payload) => push().sendToPref(EV_PUSH_CHANNEL, payload), now,
  }));
  const evCharge = buildEvChargingController({ evCharging, evSessions });

  const demoPricing = buildDemoPricing({ db, sale });
  // Demo mode rule 26 — without the bookings plugin no « Mon bain » session can exist, real or fictitious: the demo lists no bath space and a demo on one falls back to a lodging.
  const NO_BATH_SPACE = Object.freeze({ findEnabled: () => null, listAll: () => [], listEnabled: () => [] });
  const shownBathSpaces = () => (bookingAccess() ? bathSpaces() : NO_BATH_SPACE);
  const demoBlock = buildDemoBlock({ lodgings, bathSpaces: shownBathSpaces });
  const guestSession = buildGuestSession({
    sessions, stays, stayLinks, lodgings, now, demoLinks, onDemoGone: (id) => forgetDemoSessions([id]), ...(httpsEnabled ? { httpsEnabled } : {}),
    demoExtraHours: (sessionId, key) => demoCommands().extraHours(sessionId, key),
    sessionLinks, bathSpaces: shownBathSpaces, bookingOf: (bookingId) => { const offer = bookingAccess(); return offer ? offer.sessionOf(bookingId) : null; },
  });
  // specs/guest-app/guest-app-arrival-signal.md — « Signaler mon arrivée »: the card's field of `/me` and « Ma séance », the guest's tap, and the staff's reads.
  const arrivalSignal = buildArrivalSignalController({
    signals: arrivalSignals, arrivals, stays, lodgings, demoOrders, push, now,
    bookingOf: (bookingId) => { const offer = bookingAccess(); return offer ? offer.sessionOf(bookingId) : null; },
    isSasLive: () => registry.isLive('sas'),
  });
  const bath = buildBathSessionController({
    sessions, sessionLinks, bathSpaces, orders, items, serviceHours, guestSession, access: bookingAccess, payments, push, guestHost, maxOrderTotal, settingsStore, now, appName,
    mediaPath: (mediaId) => lodgings().mediaPath(mediaId), translator, db, ...(suggestions ? { suggestions } : {}),
    onlineEstateCards, demoOrders, demoCommands, demoBlock, destination: destinationNow, arrivalSignalOf: arrivalSignal.viewOf,
  });
  const shop = buildShopController({
    items, stayLines, orders, serviceHours, stock, scheduler, translator, now, fulfilment, orderCollection: collectionOf, demoPricing,
    capacityOf: (propertyId) => Number((db().prepare('SELECT maxGuests FROM read_properties WHERE id = ?').get(Number(propertyId)) || {}).maxGuests) || 0,
  });

  /**
   * Rules 70, 89, 90 — `{ shop, bath }` for the reminder e-mails of a stay: the stay's lodging shows the shop with an article sold
   * and takes orders now (`collectionOf` arrival or departure); the bath when it sells an hourly resource and the stay holds hours
   * of it not yet placed, or has free minutes of it left.
   */
  function emailFacts(reservationId) {
    const stay = stays().byId(reservationId);
    const lodging = stay && lodgings().findEnabled(stay.propertyId);
    const gate = Boolean(lodging && stayModules.gateOn(lodging.modules));
    if (!lodging || !controller.shownKeys(lodging, 'preArrival').includes('shop')) return { shop: false, bath: false, gate };
    if (!['arrival', 'departure'].includes(collectionOf(reservationId, now()))) return { shop: false, bath: false, gate };
    const { sold, extras } = shop.soldFor({ stay, lodging: { propertyId: stay.propertyId } });
    // specs/sas/sas-cleaning-platform-price.md rule 7 — a cleaning the stay already has is not shown, so it does not open the shop.
    if (!sold.some((s) => !s.alreadyTaken)) return { shop: false, bath: false, gate };
    const baths = sold.filter((s) => s.kind === 'resource' && s.hourly);
    const bath = baths.some((s) => shop.includedHoursLeft(extras, s.row.id) > 0 || (s.freeMinutes && s.freeMinutes.left > 0));
    return { shop: true, bath, gate };
  }

  /** specs/emails/pre-arrival-app-entries.md rules 1, 3 — what the stay still has to enter in the app, for the pre-arrival e-mails. */
  function emailEntries(reservationId) {
    const stay = stays().byId(reservationId);
    return stay ? { bedPlan: bedPlanApi.emailStateOf(stay), cotInApp: babyBed.offeredTo(stay) } : { bedPlan: null, cotInApp: false };
  }

  /** specs/guest-app/guest-app-come-to-estate.md — `/me`'s « Venir au domaine » card, or null: a live stay in its window, a destination set; a demo shows it before the arrival. */
  const estateCardOf = (guest, at, lang) => {
    const { stay } = guest;
    if (!stay || !['stay', 'preArrival'].includes(guest.mode)) return null;
    if (!stayModules.cardOn(guest.lodging.modules)) return null;
    const destination = destinationNow();
    if (!destination) return null;
    if (stay.demo) return guest.mode === 'preArrival' ? comeToEstate.cardView(destination, lang) : null;
    if (stay.kind !== 'reservation') return null;
    const marks = stays().arrivalMarks(stay.id);
    if (!marks || !comeToEstate.cardShows({ startDate: stay.startDate, at, ...marks })) return null;
    return comeToEstate.cardView(destination, lang);
  };

  // specs/guest-app/guest-app-baby-bed-offer.md — « Un lit bébé peut être installé » on `/me`, and the guest's booking of it.
  const babyBed = buildBabyBedController();
  // specs/guest-app/guest-app-party-and-beds.md — « Couchages »: the home card, the page and the fiche's block.
  const bedPlanApi = buildBedPlanController({
    db, stays, lodgings, assignments: bedAssignments, push, now,
  });
  // Section D (rule 37) — the overflow lodging's own bed plan, an extra tab of « Couchages », and the link shown on both fiches.
  const overflowBeds = buildOverflowBedsController({
    db, stays, lodgings, assignments: bedAssignments, links: overflowLinks, now,
  });
  const bedPlanRoutes = { ...bedPlanApi, ...overflowBeds };
  const home = buildHomeController({
    homeBlocks, lodgings, homeData, now, demoCommands,
  });
  const places = buildPlacesController({ placesModel, estatePosition: () => establishmentFacts.destinationOf(db()).position, now });
  const controller = buildSessionController({
    lodgings, sessions, stays, stayLinks, orders, guestSession, soliomapUrl, soliomapFeed, now, appName, soliomapEmbed, demoLinks,
    bathCards: shop.bathCards,
    arrivalCard: (guest, at, lang) => arrivalTime.cardOf(guest, at, lang),
    arrivalSignalOf: arrivalSignal.viewOf,
    estateCard: (guest, at, lang) => estateCardOf(guest, at, lang),
    babyBedOf: babyBed.offerOf,
    bedsCardOf: bedPlanApi.cardOf,
    homeReady: home.ready,
    evReady: () => Boolean(evConfig()),
    evCardOf: (stay, lang) => evCharging().homeCard(stay, lang),
    destinationSet: () => Boolean(destinationNow()),
    visitKeys: (req) => bath.shownKeysOf(req),
    visitMe: (req, res) => bath.me(req, res),
    demoBlock,
    bathSpaces: shownBathSpaces,
    pending,
    shareUrl: (stayId) => { const host = guestHost(); return host ? stayLinkUrl(host, stayLinks().ensure(stayId, now()).token) : null; },
    publishedPlaces: places.publishedCount,
    onlineEstateCards,
    ...(readGateUrl ? { readGateUrl } : {}),
    ...(readGateStart ? { readGateStart } : {}),
  });
  const bathAdmin = buildBathAdminController({
    bathSpaces, sessionLinks, access: bookingAccess, guestHost, now, appName, mediaPath: (mediaId) => lodgings().mediaPath(mediaId), mediaExists: (mediaId) => items().mediaExists(mediaId),
    sendAppLink: (args) => {
      const offer = bookingAccess();
      if (!offer || typeof offer.sendAppLink !== 'function') throw new Error('hourly-resources cannot send the app link');
      return offer.sendAppLink(args);
    },
  });
  /** Rule 13 — the outside sessions whose bath space shows the gate, in [from, to]: what the gate keys list. */
  function gateSessions({ from, to }) {
    const offer = bookingAccess();
    if (!offer) return [];
    return offer.sessionsAround({ from, to }).filter((booking) => {
      const space = bathSpaces().findEnabled(booking.resourceId);
      return space && readBathModules(space.modules).some((m) => m.key === 'gate' && m.on);
    });
  }
  const arrivalOrders = buildArrivalOrdersController({
    db, orders, stays, stayLines, shop, stock, alertStock, sale, now, bookingOf: (bookingId) => { const offer = bookingAccess(); return offer ? offer.sessionOf(bookingId) : null; },
  });
  const links = buildStayLinksController({
    stayLinks, stays, lodgings, sessions, guestHost, now, appName,
    sendAppLink: (args) => sendStayAppLink({ database: db(), ...args }),
  });
  const stayCode = buildStayCodeController({ resolver: stayCodeResolver, links, log });
  const orderBook = buildOrdersController({
    db, orders, stays, lodgings, shop, scheduler, serviceHours, sale, payments, push, maxOrderTotal, guestHost, now, stock, alertStock, fulfilment, translator,
    demoPricing, demoOrders, arrivalTime: () => arrivalTime, party: () => party,
  });
  // specs/sas/arrival-sas-rework.md rules 14, 30-34 — « Ma note » and « Régler ma note »: the card link is the order book's own money path.
  const note = buildNoteController({
    db, orders, stays, payments, notePayments, guestHost, now, translator,
  });
  // The arrival hour of the guest (specs/guest-app/guest-app-arrival-time.md): built after the orders, whose card payment it shares (rule 15).
  const arrivalTime = buildArrivalTimeController({
    db, arrivals, orders, stays, stayLines, lodgings, shop, scheduler, serviceHours, payments, push, maxOrderTotal, guestHost, now, translator,
    demoPricing, demoOrders, replay: (res, order) => orderBook.replay(res, order),
    deliveries: (stay, options) => orderBook.moveDeliveriesAfter(stay, options),
  });
  // specs/guest-app/guest-app-party-and-beds.md rules 1-10 — « Voyageurs »: built after the orders, whose card payment it shares.
  const party = buildPartyController({
    db, lodgings, orders, stays, payments, push, guestHost, now, bedsCardOf: bedPlanApi.cardOf, replay: (res, order) => orderBook.replay(res, order), links: overflowLinks,
  });
  const resolver = buildBookletResolver({
    booklet, media, soldKeysOf: shop.soldKeysOf, shownKeys: (lodging, mode, guest) => (lodging.kind === 'bath' ? [] : controller.shownKeys(lodging, mode, guest)),
    publishedPlacesIn: (category) => placesModel().countPublishedIn(category),
  });
  const estate = buildEstateCardsController({
    cards: estateCards, media, resolver, shownKeysOf: controller.shownKeysOf, uploadsDir, now, transaction: (run) => db().transaction(run)(),
    estatePosition: () => establishmentFacts.destinationOf(db()).position,
  });
  const lodgingsController = buildLodgingsController({
    lodgings, booklet, appName, guestHost, now,
  });
  const itemsController = buildItemsController({
    items, stock, alertStock, now, translator,
  });
  const studioSettingsController = buildStudioSettingsController({
    lodgings, settingsStore, soliomapFeed, now, publicUrl, demoLinks, sessions, guestHost, forgetDemoSessions, bathSpaces: shownBathSpaces,
  });
  const studioController = buildStudioController({
    booklet, media, lodgings, resolver, uploadsDir, now, bathSpaces,
  });
  // The Studio's engine (rules 1-27): the subjects the core and the plugins declared, drawn and saved through the models above.
  const studioEngine = createStudioEngine({
    subjects,
    db,
    now,
    settingsStore,
    appName,
    resolver,
    guestHost,
    homeData,
    models: {
      lodgings, bathSpaces, subjectValues, booklet, media, items, homeBlocks, serviceHours,
    },
    controllers: {
      studio: studioController, studioSettings: studioSettingsController, items: itemsController, home, places, lodgings: lodgingsController, estate,
    },
    // The inputs of a module's prerequisite (rule 20): the very facts `/me` and « Mon bain » judge, here on the draft's values.
    factsOf: (kind, id, values) => (kind === 'session'
      ? bath.factsOf({ resourceId: Number(id), contacts: establishmentFacts.guestContactsOf(db()) }, now())
      : controller.factsOf({ propertyId: Number(id), wifi: values.wifi || {}, contacts: establishmentFacts.guestContactsOf(db()) })),
  });
  const ordersAdmin = buildOrdersAdminController({ orders, stays, lodgings, now, settleGoneSessions: cancelOrdersOfGoneSessions, bookingOf: (bookingId) => { const offer = bookingAccess(); return offer ? offer.sessionOf(bookingId) : null; } });
  return {
    // specs/pricing/hourly-absences.md rule 16 — the orders to deliver inside an absence being entered.
    absenceImpact: (range) => absenceImpact.impactOf(range, {
      orders: orders(),
      bookingOf: (bookingId) => { const offer = coreBookingAccess(); return offer ? offer.sessionOf(bookingId) : null; },
      scheduleOf: (from) => serviceHours().scheduleFor(null, { from }),
    }),
    publicRouter: buildPublicRouter({
      controller, shop, orders: orderBook, arrivalTime, booklet: buildBookletController({ resolver, guestSession, lodgings }), guestSession, limiters, appName,
      manifestModules: () => lodgings().listEnabled().flatMap((l) => stayModules.readModules(l.modules).filter((m) => m.on).map((m) => m.key)),
      home, places, note, bath, arrivalSignal, babyBed, bedPlan: bedPlanRoutes, party, stayCode, evCharge, estate,
    }),
    adminRouter: buildAdminRouter({
      lodgings: lodgingsController,
      items: itemsController,
      studioSettings: studioSettingsController,
      serviceHours: buildServiceHoursController({ serviceHours }),
      studio: studioController,
      bathAdmin,
      stayLinks: links,
      orders: { ...ordersAdmin, amend: arrivalOrders.amend, cancel: arrivalOrders.cancel },
      home, places, arrivalTime, arrivalSignal, bedPlan: bedPlanRoutes, evCharge, estate,
      subjects: buildStudioSubjectsController({ engine: studioEngine }),
    }),
    // specs/guest-app/guest-app-home-automation.md rule 4 — what the house is asked to send.
    homeSelection: () => {
      const pairs = new Map([...home.selection(), ...evCharging().selection()].map((p) => [`${p.equipmentId}\u0000${p.alias}`, p]));
      return [...pairs.values()].sort((a, b) => a.equipmentId.localeCompare(b.equipmentId) || a.alias.localeCompare(b.alias));
    },
    // specs/guest-app/guest-app-ev-charging.md rules 12-13, 13a-13b — the departure SAS step, the departure guard, a stay that is gone, the plug-in session.
    evSasView: (reservationId) => evCharging().payerOf(reservationId),
    evDepartureRefusal: (reservation) => (evCharging().payerOf(reservation.id) ? EV_CHARGE_ACTIVE : null),
    evChargeActive: () => Boolean(evCharges().current()),
    releaseEv: (reservationId, options) => evCharging().release(reservationId, options),
    observeEv: () => evSessions().observe(),
    sessions,
    // specs/guest-app/guest-app-bath-session-access.md rules 3-4, 13 — the link of an outside booking, and its fiche routes.
    sessionAppUrl: bathAdmin.emailUrl,
    gateSessions,
    bathAdmin,
    // Rule 9bis — where the stay link is given: the SAS step, the confirmation and the reminder e-mails.
    stayLinkAvailable: links.available,
    stayAppUrl: links.emailUrl,
    stayLinks: links,
    lodgingEnabled: (propertyId) => Boolean(lodgings().findEnabled(Number(propertyId))),
    shownKeysOf: controller.shownKeysOf,
    serviceHoursConfigured: () => serviceHours().isConfigured(),
    // Rules 35-36 — the order's side of its paid card link, and the expiry of the unpaid ones.
    orderPaid: (event) => {
      const order = orders().findById(event.ref);
      return order && order.resourceBookingId ? bath.paid({ order, ...event }) : orderBook.paid(event);
    },
    notePaid: note.paid,
    noteSold: note.sold,
    noteChanged: note.changed,
    expireOrders: orderBook.expireDue,
    // Rule 71 — what the arrival SAS names of the stay's app orders. Rule 72 — a stay that is gone cancels its orders. Rules 70, 89 — what the J-7 and J-2 e-mails may promise.
    ordersAtArrival: arrivalOrders.dataFor,
    recentOrders: ordersAdmin.recent,
    cancelOrdersOf,
    cancelOrdersOfGoneSessions,
    emailFacts,
    emailEntries,
    hasBedPlan: (propertyId) => bedPlan.hasBeds(lodgings().bedPlanOf(Number(propertyId))),
    // specs/guest-app/guest-app-come-to-estate.md rule 14 — the J-2 e-mail's route line needs a destination to open on.
    // Rule 13 — and the stay's lodging must show the card.
    estateRouteFor: (reservationId) => {
      const stay = stays().byId(reservationId);
      const lodging = stay && lodgings().findEnabled(stay.propertyId);
      return Boolean(lodging && stayModules.cardOn(lodging.modules) && destinationNow());
    },
    // Rule 55 (pricing-components) — a sale of source `shop` that names an order tells the staff of it.
    orderSold: orderBook.orderSold,
    // Rules 37ter-37quater — the stock follows every reservation, whoever wrote its lines.
    reconcileStock,
    sweepStock,
  };
}

function register(ctx) {
  ctx.migrations([...MIGRATIONS]);
  // Edge case of the EV rules — the socket and the price are not cleared (nor the socket changed) while a charge is active.
  ctx.settings.declare(settings.declaredWith((key, value) => lockedSettingRefusal({
    active: api.evChargeActive(), key, value, stored: ctx.settings.get(key),
  })));
  ctx.pushChannel({ key: 'guest-orders', label: 'Commandes clients' });
  // specs/guest-app/guest-app-arrival-time.md rule 26 — the hour a guest gives or changes, on its own switch.
  ctx.pushChannel({ key: PUSH_CHANNEL, label: 'Heures d’arrivée, de départ et séances' });
  // specs/guest-app/guest-app-arrival-signal.md rule 11 — « Signaler mon arrivée » rings the staff on its own switch, on by default.
  ctx.pushChannel({ key: arrivalSignalWords.PUSH_CHANNEL, label: 'Client arrivé' });
  // specs/guest-app/guest-app-party-and-beds.md rule 26 — the guest's message on the bed plan (and, later, the travellers added) on its own switch.
  ctx.pushChannel({ key: bedPlanWords.PUSH_CHANNEL, label: 'Voyageurs et couchages' });
  // specs/guest-app/guest-app-ev-charging.md rule 13b — a charge starting while a guest is the payer.
  ctx.pushChannel({ key: EV_PUSH_CHANNEL, label: 'Recharge VE' });

  // Rule 58 — a stored guest host equal to GuestFlow's own address is ignored: no link, no QR, no app on it.
  const guestHost = () => settings.effectiveGuestHost(ctx.settings.get('guestHost'), corePublicUrl());
  const api = buildGuestApi({
    db: () => ctx.db,
    soliomapUrl: () => ctx.settings.get('soliomapUrl'),
    appName: () => settings.appNameOf(ctx.settings.get('appName'), sdk.coreModule('settingsModel').read().companyName),
    soliomapEmbed: () => ['1', 1, true].includes(ctx.settings.get('soliomapEmbed')),
    guestHost,
    publicUrl: corePublicUrl,
    maxOrderTotal: () => Number(ctx.settings.get('maxOrderTotal')) || 500,
    settingsStore: () => ctx.settings,
    log: (line) => ctx.log.info(line),
    limiters: {
      ...createGuestLimiters(),
      read: sdk.middleware.publicApiLimiter,
      status: sdk.coreModule('rateLimiters').paymentStatusLimiter,
    },
  });
  // What the plugin still lacks: the guest host, and the service hours (rule 40 — unconstrained until set).
  // specs/platforms/airbnb-scheduled-messages.md rule 6, §4.1 — the guest's link carrying a platform's confirmation code, for the texts a platform sends itself.
  ctx.stayCodeLink({
    urlFor: (propertyId, code) => (guestHost() && api.lodgingEnabled(propertyId) ? `https://${guestHost()}/a/${code}` : ''),
    hostSet: () => Boolean(guestHost()),
    // specs/emails/pre-arrival-app-entries.md rule 6 — the lodging has a bed plan in the Studio: its Airbnb messages ask for the beds without a date.
    hasBedPlan: (propertyId) => api.lodgingEnabled(propertyId) && api.hasBedPlan(propertyId),
  });
  ctx.absenceImpact(api.absenceImpact);
  ctx.absenceWording(require('./absenceWording'));
  // specs/clients/client-purchases-and-merge.md rules 2-3, 17 — the shop orders on the client sheet's « Achats », under their stay or session.
  ctx.clientPurchases((args) => createClientPurchases(ctx.db)(args), { afterOthers: true });
  ctx.setupStatus(() => [
    guestHost() ? null : 'adresse de l’application à configurer',
    api.serviceHoursConfigured() ? null : 'horaires du service à configurer',
  ].filter(Boolean).join(', ') || null);
  ctx.homeSelection(api.homeSelection);
  // specs/guest-app/guest-app-studio-subject-interface.md rule 3 — the shared settings, one singleton subject of the Studio.
  ctx.studioSubject(createEstablishmentSubject({ settingsStore: () => ctx.settings, evChargeActive: api.evChargeActive }));
  // Rules 35-36 — a paid card link of an order commits it, or flags its money « à rembourser ».
  ctx.paymentBasket({
    source: ORDER_SOURCE,
    paid: api.orderPaid,
    labels: ORDER_REFUND_LABELS,
  });
  // specs/sas/arrival-sas-rework.md rules 31-35 — a paid « Régler ma note » link collects the pending complement and settles the sales as one note.
  ctx.paymentBasket({
    source: NOTE_SOURCE,
    paid: api.notePaid,
    labels: NOTE_REFUND_LABELS,
  });
  ctx.mount('/public/v1/guest', api.publicRouter, { public: true });
  // Plan step 50 — the guest app on its own host, the studio at /studio for an admin (rule 47).
  const guestDist = (() => { let dir = null; return () => { if (!dir) dir = hosting.distDirOf('guest'); return dir; }; })();
  const studioDist = (() => { let dir = null; return () => { if (!dir) dir = hosting.distDirOf('studio'); return dir; }; })();
  ctx.webApp({
    key: 'guest',
    host: guestHost,
    handler: hosting.staticApp({
      dir: guestDist,
      geolocation: true,
      csp: () => hosting.guestCsp({
        frameOrigin: hosting.soliomapFrameOrigin({ soliomapUrl: ctx.settings.get('soliomapUrl'), soliomapEmbed: ctx.settings.get('soliomapEmbed') }),
        imageOrigin: hosting.soliomapImageOrigin({ soliomapUrl: ctx.settings.get('soliomapUrl') }),
      }),
    }),
  });
  ctx.webApp({
    key: 'studio',
    path: '/studio',
    handler: hosting.adminOnly(hosting.staticApp({ dir: studioDist, base: '/studio', csp: () => hosting.studioCsp() })),
  });
  ctx.mount('/api/guest-app', api.adminRouter);
  // Rule 44bis — the orders of the last 24 hours, a subject of the home beside « Nouvelles réservations » (information, never pinned).
  ctx.attention({ key: 'guest-orders-recent', rank: 14, handler: (req, res) => api.recentOrders(req, res), summarize: summarizeRecent });
  // specs/guest-app/guest-app-bath-session-access.md rule 4 — the fiche « Passage »'s « Lien Mon bain », under the bookings' own path.
  ctx.route('get', '/api/resource-bookings/:id/guest-link', (req, res, next) => api.bathAdmin.read(req, res, next));
  ctx.route('post', '/api/resource-bookings/:id/guest-link', (req, res, next) => api.bathAdmin.regenerate(req, res, next));
  // specs/guest-app/guest-app-link-email.md rule 3 — « Envoyer par e-mail » of the stay's QR, under the reservations' own path.
  ctx.route('post', '/api/reservations/:id/stay-link/send', (req, res, next) => api.stayLinks.send(req, res, next));
  ctx.route('post', '/api/resource-bookings/:id/guest-link/send', (req, res, next) => api.bathAdmin.send(req, res, next));
  // Rules 3, 13 — what the confirmation e-mails and the gate keys ask of the app.
  ctx.outsideSessionApp({ urlOf: (bookingId) => api.sessionAppUrl(bookingId), gateSessions: (range) => api.gateSessions(range) });
  // Rule 9bis (a) — the reception runs the arrival SAS, where the stay link is shown and regenerated; rules 43, 45 —
  // it delivers the orders from its planning cards, which carry no amount. The orders list, amounts and payment
  // included, is the admin's page (reception-role-checkin-only.md rule 4: no money to the reception).
  ctx.reception([
    { method: 'GET', re: /^\/guest-app\/reservations\/\d+\/stay-link$/ },
    { method: 'POST', re: /^\/guest-app\/reservations\/\d+\/stay-link\/regenerate$/ },
    // specs/guest-app/guest-app-link-email.md rules 3-4 — the same QR block, with « Envoyer par e-mail », in both arrival SAS (stay and outside bath session).
    { method: 'POST', re: /^\/reservations\/\d+\/stay-link\/send$/ },
    { method: 'GET', re: /^\/resource-bookings\/\d+\/guest-link$/ },
    { method: 'POST', re: /^\/resource-bookings\/\d+\/guest-link(\/send)?$/ },
    // specs/guest-app/guest-app-arrival-signal.md rule 15 — the hour the guest told the team they had arrived, on the fiches and the planning cards.
    { method: 'GET', re: /^\/guest-app\/reservations\/\d+\/arrival-signal$/ },
    { method: 'GET', re: /^\/guest-app\/resource-bookings\/\d+\/arrival-signal$/ },
    { method: 'GET', re: /^\/guest-app\/arrival-signals\/pending$/ },
    { method: 'POST', re: /^\/guest-app\/orders\/\d+\/delivered$/ },
    // Rule 87 — the arrival SAS changes an unpaid order; the reception only on its arrival day (judged by the handler).
    { method: 'POST', re: /^\/guest-app\/orders\/\d+\/amend$/ },
    // specs/sas/arrival-sas-rework.md rule 11 — and cancels one from the SAS recap, on the same terms.
    { method: 'POST', re: /^\/guest-app\/orders\/\d+\/cancel$/ },
    // specs/sas/arrival-sas-rework.md rules 22-25 — and plans the bath from the SAS, on the same day-window terms (judged by the handler).
    { method: 'GET', re: /^\/guest-app\/reservations\/\d+\/bath\/shifts$/ },
    { method: 'POST', re: /^\/guest-app\/reservations\/\d+\/bath\/move(\/quote)?$/ },
    { method: 'GET', re: /^\/guest-app\/planning\/order-cards$/ },
    // Rule 37quater — the reservation editor's « Stock : épuisé » warning.
    { method: 'GET', re: /^\/guest-app\/stock$/ },
    // specs/guest-app/guest-app-ev-charging.md rule 4 — the « Prise VE » line of the home is the reception's too: who the garage socket bills.
    { method: 'GET', re: /^\/guest-app\/ev-charging$/ },
    { method: 'PUT', re: /^\/guest-app\/ev-charging\/payer$/ },
  ]);
  // Rule 9bis (a) — the SAS « Portail » step becomes « Mon séjour » while this stay has a link to show; rule 71 — the
  // « Commandes Mon séjour » step lists the orders taken before the arrival, when there are some.
  ctx.sasData((reservationId) => {
    const ordersAtArrival = api.ordersAtArrival(reservationId);
    const evCharge = api.evSasView(reservationId);
    return { available: api.stayLinkAvailable(reservationId), ...(ordersAtArrival ? { ordersAtArrival } : {}), ...(evCharge ? { evCharge } : {}) };
  });
  // Rule 12 — the departure SAS cannot be committed while the stay is the payer of the socket.
  ctx.sasCommit({
    step: 'ev-charge', validate: () => ({ ok: true }), complementItems: () => [], write: () => {}, validateDeparture: api.evDepartureRefusal,
  });
  // Rule 9bis (b) — the reminder e-mails' « Lien Mon séjour », declared by this plugin (emailContext.js).
  ctx.emailContext({
    tokens: [...stayAppEmail.TOKENS],
    flags: [...stayAppEmail.FLAGS],
    build: (reservationId) => {
      const stayUrl = api.stayAppUrl(reservationId);
      const facts = stayUrl ? api.emailFacts(reservationId) : {};
      const entries = stayUrl ? api.emailEntries(reservationId) : {};
      return stayAppEmail.stayAppEmailContext({
        stayUrl, gateUrl: gate.keyUrlOf(reservationId), shop: facts.shop, bath: facts.bath, gate: facts.gate,
        destination: api.estateRouteFor(reservationId), bedPlan: entries.bedPlan, cotInApp: entries.cotInApp,
      });
    },
  });

  // Rule 36 — every minute, an order unpaid 30 minutes on expires and its slots go back to the planning.
  ctx.jobs.every({
    name: 'order-expiry',
    intervalMs: 60 * 1000,
    bootDelayMs: 30 * 1000,
    run: async () => { api.expireOrders(); api.cancelOrdersOfGoneSessions(); },
  });

  // Rule 55 (pricing-components) — the staff's push for an order is an observer of the sale, never part of it.
  ctx.events.on('extraSale.sold', (event) => {
    api.orderSold(event);
    api.noteSold(event);
  });

  // Rule 40 (arrival-sas-rework) — a line moved changes the amount due: the open note link minted for the old amount is withdrawn (a fiche save does it below).
  ctx.events.on('extraSale.lineMoved', (event) => api.noteChanged(event));

  // Rules 13a-13b — the plug-in session is read from the house's `vehicle` reading, which arrives at most once a minute.
  ctx.jobs.every({
    name: 'ev-session',
    intervalMs: 30 * 1000,
    bootDelayMs: 25 * 1000,
    run: async () => { api.observeEv(); },
  });

  // Rule 37ter — the website and the staff sell too: every reservation event brings the stock to date.
  STOCK_EVENTS.forEach((name) => ctx.events.on(name, ({ reservationId } = {}) => {
    if (!reservationId) return;
    // Rule 72 — a stay that is no longer a reservation (cancelled, superseded, deleted) cancels its orders first.
    if (name !== 'reservation.created') api.cancelOrdersOf(reservationId);
    // EV rule 13 — a stay deleted or cancelled while it is the payer frees the socket, nothing billed.
    if (name === 'reservation.deleted' || name === 'reservation.cancelled') api.releaseEv(reservationId, { cancelled: name === 'reservation.cancelled' });
    if (name === 'reservation.updated') api.noteChanged({ reservationId });
    api.reconcileStock(reservationId);
  }));
  ctx.jobs.every({
    name: 'stock-arrivals',
    intervalMs: STOCK_SWEEP_MS,
    bootDelayMs: 45 * 1000,
    run: async () => { api.sweepStock(); },
  });

  ctx.jobs.every({
    name: 'stale-uploads',
    intervalMs: DAY_MS,
    bootDelayMs: 210 * 1000,
    run: async () => { mediaFiles.removeStaleUploads(coreUploadsDir(), Date.now() - DAY_MS); },
  });

  ctx.jobs.every({
    name: 'session-purge',
    intervalMs: DAY_MS,
    bootDelayMs: 200 * 1000,
    run: async () => { api.sessions().purgeExpired(new Date()); },
  });

  ctx.data({
    tables: [...TABLES],
    describe: (db) => {
      const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
      const lines = [];
      const lodgings = db.prepare("SELECT COUNT(*) AS n FROM guest_app_subject_values WHERE type = 'lodging'").get().n;
      if (lodgings) lines.push({ label: lodgings > 1 ? `${lodgings} logements configurés` : '1 logement configuré', count: lodgings });
      // Rule 59 — the booklet work the erase drops, and the photos it deletes from the disk.
      const pages = count('guest_booklet_pages');
      if (pages) lines.push({ label: pages > 1 ? `${pages} pages de livret` : '1 page de livret', count: pages });
      const cards = count('guest_estate_cards');
      if (cards) lines.push({ label: cards > 1 ? `${cards} fiches du domaine` : '1 fiche du domaine', count: cards });
      const mediaCount = (kind) => db.prepare('SELECT COUNT(*) AS n FROM guest_media WHERE kind = ?').get(kind).n;
      const photos = mediaCount('image');
      if (photos) lines.push({ label: photos > 1 ? `${photos} photos` : '1 photo', count: photos });
      const videos = mediaCount('video');
      if (videos) lines.push({ label: videos > 1 ? `${videos} vidéos` : '1 vidéo', count: videos });
      const orders = count('guest_orders');
      if (orders) lines.push({ label: orders > 1 ? `${orders} commandes clients` : '1 commande client', count: orders });
      const sessions = count('guest_sessions');
      if (sessions) lines.push({ label: sessions > 1 ? `${sessions} sessions clients` : '1 session client', count: sessions });
      return lines;
    },
    // Rule 59 — the photos sit under the uploads, served by `/uploads`: erased with the tables, they are served no more.
    // The core calls this inside its erase transaction, before the tables go: the files are deleted once that
    // transaction is over, and only if it dropped the tables — a rolled-back erase keeps the photos (audit R36b N5).
    purge: (db) => {
      const uploadsDir = coreUploadsDir();
      if (!db || !db.inTransaction) return mediaFiles.eraseAll(uploadsDir);
      queueMicrotask(() => {
        try {
          if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'guest_media'").get()) return;
          mediaFiles.eraseAll(uploadsDir);
        } catch (err) {
          console.error('[plugin:guest-app] photo erasure failed:', err && err.message ? err.message : err);
        }
      });
      return undefined;
    },
  });
}

module.exports = {
  id, register, buildGuestApi, memorySettings, coreLineStates,
};
